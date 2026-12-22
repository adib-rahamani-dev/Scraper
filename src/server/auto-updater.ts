import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { APP_VERSION, UPDATE_REPOSITORY } from '../shared/app-version.js';
import { compareVersions, verifyEnvelope, type UpdateTrust } from '../shared/update-security.js';
import { saveRevokedLicenseIds } from './license-guard.js';
import { installedStatus, latestRelease, stageUpdate } from './native-update-core.js';

export type AutoUpdateState = {
  installedVersion: string;
  latestVersion: string;
  available: boolean;
  changelog: string;
  repository: string;
  lastCheckedAt: string | null;
  checking: boolean;
  applying: boolean;
  canDirectUpdate: boolean;
  error: string;
  releaseUrl: string;
};

const CURRENT_APP_VERSION = APP_VERSION;

let state: AutoUpdateState = {
  installedVersion: CURRENT_APP_VERSION,
  latestVersion: CURRENT_APP_VERSION,
  available: false,
  changelog: '',
  repository: UPDATE_REPOSITORY,
  lastCheckedAt: null,
  checking: false,
  applying: false,
  canDirectUpdate: false,
  error: '',
  releaseUrl: '',
};

let applyingPromise: Promise<{ applying: boolean; upToDate?: boolean; version: string }> | null = null;

function loadUpdateTrust(): UpdateTrust | null {
  const candidates = [
    process.env.LEAD_RADAR_INSTALL_ROOT ? join(resolve(process.env.LEAD_RADAR_INSTALL_ROOT), 'update-public.json') : '',
    resolve('update-public.json'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      return JSON.parse(readFileSync(candidate, 'utf8')) as UpdateTrust;
    } catch { /* ignore */ }
  }
  return null;
}

function readDiskResultStatus(installRoot: string): string {
  const file = join(installRoot, 'update-result.json');
  if (!existsSync(file)) return '';
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { status?: string };
    return String(parsed?.status ?? '');
  } catch {
    return '';
  }
}

export function getAutoUpdateState(): AutoUpdateState {
  const installRoot = process.env.LEAD_RADAR_INSTALL_ROOT ? resolve(process.env.LEAD_RADAR_INSTALL_ROOT) : '';
  const trust = loadUpdateTrust();
  const canDirectUpdate = Boolean(installRoot && existsSync(join(installRoot, 'current-app.txt')));
  const diskStatus = canDirectUpdate ? readDiskResultStatus(installRoot) : '';
  const applying = canDirectUpdate ? (diskStatus === 'applying' || Boolean(applyingPromise)) : false;
  return {
    ...state,
    applying,
    repository: trust?.repository || state.repository,
    canDirectUpdate,
  };
}

export async function checkForUpdatesNow(): Promise<AutoUpdateState> {
  if (state.checking) return getAutoUpdateState();
  state.checking = true;
  state.error = '';
  const trust = loadUpdateTrust();
  const installRoot = process.env.LEAD_RADAR_INSTALL_ROOT ? resolve(process.env.LEAD_RADAR_INSTALL_ROOT) : '';

  try {
    if (installRoot && existsSync(join(installRoot, 'current-app.txt'))) {
      const currentRaw = readFileSync(join(installRoot, 'current-app.txt'), 'utf8').trim();
      if (currentRaw === 'STUB') {
        state = {
          ...state,
          installedVersion: 'STUB',
          latestVersion: CURRENT_APP_VERSION,
          available: false,
          checking: false,
          canDirectUpdate: true,
          lastCheckedAt: new Date().toISOString(),
          error: '',
        };
        return getAutoUpdateState();
      }
      const status = await installedStatus(installRoot);
      const next = await latestRelease(installRoot);
      state = {
        ...state,
        installedVersion: status.installedVersion,
        latestVersion: next.release.version,
        available: next.available,
        changelog: next.changelog || '',
        repository: next.trust.repository,
        lastCheckedAt: new Date().toISOString(),
        checking: false,
        applying: status.state?.status === 'applying',
        canDirectUpdate: true,
        error: '',
        releaseUrl: `https://github.com/${next.trust.repository}/releases/tag/v${next.release.version}`,
      };
      return getAutoUpdateState();
    }

    if (!trust) {
      throw new Error('پیکربندی مخزن انتشار (update-public.json) در دسترس نیست.');
    }
    const response = await fetch(`https://github.com/${trust.repository}/releases/latest/download/update.json`, {
      headers: { 'user-agent': `LeadRadarUpdater/${APP_VERSION}` },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      throw new Error('نسخهٔ جدید از گیت‌هاب قابل دریافت نبود.');
    }
    const envelope = await response.json();
    const verified = verifyEnvelope(envelope, trust);
    if (Array.isArray(verified.revokedIds)) {
      saveRevokedLicenseIds(verified.revokedIds);
    }
    state = {
      ...state,
      installedVersion: CURRENT_APP_VERSION,
      latestVersion: verified.version,
      available: compareVersions(verified.version, CURRENT_APP_VERSION) > 0,
      changelog: verified.changelog || '',
      repository: trust.repository,
      lastCheckedAt: new Date().toISOString(),
      checking: false,
      canDirectUpdate: false,
      error: '',
      releaseUrl: `https://github.com/${trust.repository}/releases/tag/v${verified.version}`,
    };
    return getAutoUpdateState();
  } catch (error) {
    state = {
      ...state,
      checking: false,
      lastCheckedAt: new Date().toISOString(),
      error: error instanceof Error ? error.message : 'بررسی آپدیت ناموفق بود.',
    };
    return getAutoUpdateState();
  }
}

export async function applyDesktopUpdateNow(expectedVersion?: string): Promise<{ applying: boolean; upToDate?: boolean; version: string }> {
  if (applyingPromise) return applyingPromise;
  const installRoot = process.env.LEAD_RADAR_INSTALL_ROOT ? resolve(process.env.LEAD_RADAR_INSTALL_ROOT) : '';
  if (!installRoot || !existsSync(join(installRoot, 'current-app.txt'))) {
    throw new Error('آپدیت خودکار مستقیم فقط در نسخهٔ نصبی دسکتاپ فعال است.');
  }
  const run = (async () => {
    const latest = await latestRelease(installRoot);
    if (!latest.available) {
      return { applying: false, upToDate: true, version: latest.release.version };
    }
    const targetVersion = expectedVersion || latest.release.version;
    state.applying = true;
    try {
      return await stageUpdate(installRoot, targetVersion);
    } catch (error) {
      state.applying = false;
      throw error;
    }
  })();
  applyingPromise = run;
  try {
    return await run;
  } finally {
    applyingPromise = null;
  }
}

export function startAutoUpdateScheduler(): void {
  if (process.env.VITEST) return;
  const initialDelay = setTimeout(() => {
    void checkForUpdatesNow().catch(() => {});
  }, 8_000);
  initialDelay.unref();
  const periodic = setInterval(() => {
    void checkForUpdatesNow().catch(() => {});
  }, 4 * 60 * 60 * 1000);
  periodic.unref();
}
