import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type express from 'express';
import { PACKAGED_LICENSE_ENFORCED } from '../shared/build-seal.js';
import {
  DEFAULT_OFFLINE_GRACE_DAYS,
  LICENSE_ERROR_MESSAGES_FA,
  hashHwidFactors,
  isLicenseExpiringSoon,
  signClockAnchor,
  verifyClockAnchor,
  verifyLicenseToken,
  type LicensePlan,
  type LicenseTrustConfig,
  type LicenseVerificationResult,
} from '../shared/license.js';
import { randomBytes } from 'node:crypto';

import {
  normalizePlanId,
  resolvePlanEntitlements,
  type PlanEntitlements,
  type PlanId,
} from '../shared/plans.js';

export type LicenseStatusSnapshot = {
  enforced: boolean;
  valid: boolean;
  code: string;
  reason: string;
  hwidCode: string;
  hwidHash: string;
  plan: LicensePlan | 'dev';
  normalizedPlan?: PlanId | 'dev';
  entitlements?: PlanEntitlements;
  customer: string;
  licenseId: string;
  issuedAt: string | null;
  expiresAt: string | null;
  daysRemaining: number | null;
  expiringSoon?: boolean;
  expiringAlert?: string;
  offlineGraceActive?: boolean;
  offlineGraceDaysRemaining?: number;
  lastOnlineCheckAt?: string | null;
  features: string[];
  revokedCount: number;
};

let cachedHwid: { hwidHash: string; hwidCode: string; degraded: boolean } | null = null;
let cachedTrust: LicenseTrustConfig | null = null;
let cachedRevoked: { mtimeMs: number; ids: string[] } | null = null;
let lastAnchorWriteMs = 0;

function writeFileAtomic(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, content, 'utf8');
  renameSync(tmp, filePath);
}

function queryRegistryValue(keyPath: string, valueName: string): string {
  if (process.platform !== 'win32') return '';
  try {
    const out = execFileSync('reg.exe', ['query', keyPath, '/v', valueName, '/reg:64'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const line = out
      .split(/\r?\n/)
      .map((item) => item.trim())
      .find((item) => item.toLowerCase().startsWith(valueName.toLowerCase()) && item.includes('REG_'));
    if (!line) return '';
    const match = line.match(/REG_\w+\s+(.+)$/);
    return match?.[1]?.trim() ?? '';
  } catch {
    return '';
  }
}

export function getMachineHwid(): { hwidHash: string; hwidCode: string } {
  if (cachedHwid && !cachedHwid.degraded) return cachedHwid;
  const machineGuid = queryRegistryValue('HKLM\\SOFTWARE\\Microsoft\\Cryptography', 'MachineGuid');
  const cpuId = queryRegistryValue('HKLM\\HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0', 'ProcessorNameString');
  const boardSerial = queryRegistryValue('HKLM\\HARDWARE\\DESCRIPTION\\System\\BIOS', 'BaseBoardProduct');
  const computed = hashHwidFactors({
    machineGuid,
    cpuId,
    boardSerial,
    diskSerial: '',
    osHostname: hostname(),
  });
  const degraded = process.platform === 'win32' && !machineGuid;
  cachedHwid = { ...computed, degraded };
  return computed;
}

export function resolveLicenseDataDir(): string {
  if (process.env.LEAD_RADAR_LICENSE_DIR) return resolve(process.env.LEAD_RADAR_LICENSE_DIR);
  if (process.env.DATABASE_PATH) return dirname(resolve(process.env.DATABASE_PATH));
  if (process.env.LOCALAPPDATA && PACKAGED_LICENSE_ENFORCED) {
    return join(process.env.LOCALAPPDATA, 'LeadRadar', 'data');
  }
  return resolve('data');
}

export function licenseFilePath(): string {
  return join(resolveLicenseDataDir(), 'license.lic');
}

export function clockAnchorPath(): string {
  return join(resolveLicenseDataDir(), '.lr-clock-anchor');
}

export function revokedListPath(): string {
  return join(resolveLicenseDataDir(), 'revoked-licenses.json');
}

export function loadLicenseTrust(): LicenseTrustConfig | null {
  if (cachedTrust) return cachedTrust;
  const installCandidate = process.env.LEAD_RADAR_INSTALL_ROOT
    ? join(resolve(process.env.LEAD_RADAR_INSTALL_ROOT), 'license-public.json')
    : '';
  const candidates = PACKAGED_LICENSE_ENFORCED
    ? [installCandidate, resolve('license-public.json')].filter(Boolean)
    : [resolve('license-public.json'), installCandidate].filter(Boolean);
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as LicenseTrustConfig;
      if (parsed?.format === 'lead-radar-license-trust-v1' && parsed.licensePublicKey) {
        cachedTrust = parsed;
        return parsed;
      }
    } catch { /* ignore invalid candidate */ }
  }
  return null;
}

export function readStoredLicenseToken(): string {
  const path = licenseFilePath();
  if (!existsSync(path)) return '';
  try {
    return readFileSync(path, 'utf8').trim();
  } catch {
    return '';
  }
}

export function loadRevokedLicenseIds(): string[] {
  const path = revokedListPath();
  if (!existsSync(path)) return cachedRevoked?.ids ?? [];
  try {
    const mtimeMs = statSync(path).mtimeMs;
    if (cachedRevoked && cachedRevoked.mtimeMs === mtimeMs) return cachedRevoked.ids;
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { revokedIds?: unknown };
    if (Array.isArray(parsed?.revokedIds)) {
      const ids = parsed.revokedIds.map(String);
      cachedRevoked = { mtimeMs, ids };
      return ids;
    }
  } catch { /* ignore */ }
  return cachedRevoked?.ids ?? [];
}

export function saveRevokedLicenseIds(ids: string[]): void {
  const clean = [...new Set(ids.map((item) => item.trim()).filter(Boolean))];
  const path = revokedListPath();
  writeFileAtomic(path, JSON.stringify({ revokedIds: clean, updatedAt: new Date().toISOString() }, null, 2));
  try {
    cachedRevoked = { mtimeMs: statSync(path).mtimeMs, ids: clean };
  } catch {
    cachedRevoked = { mtimeMs: Date.now(), ids: clean };
  }
}

function readHighWaterTimestamp(hwidHash: string): number {
  const path = clockAnchorPath();
  if (!existsSync(path)) return 0;
  try {
    return verifyClockAnchor(readFileSync(path, 'utf8'), hwidHash) ?? 0;
  } catch {
    return 0;
  }
}

function writeHighWaterTimestamp(timestampMs: number, hwidHash: string): void {
  // Throttle clock-anchor disk writes to at most once every 60 seconds
  if (lastAnchorWriteMs && timestampMs - lastAnchorWriteMs < 60_000) return;
  const path = clockAnchorPath();
  const existing = readHighWaterTimestamp(hwidHash);
  if (timestampMs > existing) {
    writeFileAtomic(path, signClockAnchor(timestampMs, hwidHash));
    lastAnchorWriteMs = timestampMs;
  } else {
    lastAnchorWriteMs = timestampMs;
  }
}

export function isLicenseEnforcementActive(): boolean {
  return PACKAGED_LICENSE_ENFORCED || process.env.LEAD_RADAR_REQUIRE_LICENSE === '1';
}

export function evaluateCurrentLicense(options?: {
  tokenOverride?: string;
  trustOverride?: LicenseTrustConfig | null;
  enforceOverride?: boolean;
}): { snapshot: LicenseStatusSnapshot; result: LicenseVerificationResult } {
  const { hwidHash, hwidCode } = getMachineHwid();
  const enforced = options?.enforceOverride ?? isLicenseEnforcementActive();
  const trust = options?.trustOverride !== undefined ? options.trustOverride : loadLicenseTrust();
  const token = options?.tokenOverride !== undefined ? options.tokenOverride : readStoredLicenseToken();
  const revokedIds = loadRevokedLicenseIds();

  if (!token) {
    if (!enforced) {
      const entitlements = resolvePlanEntitlements('dev');
      return {
        snapshot: {
          enforced: false,
          valid: true,
          code: 'dev-mode',
          reason: 'حالت توسعه محلی (بدون قفل لایسنس بسته‌بندی‌شده)',
          hwidCode,
          hwidHash,
          plan: 'dev',
          normalizedPlan: 'dev',
          entitlements,
          customer: 'محیط توسعه',
          licenseId: 'DEV-LOCAL',
          issuedAt: null,
          expiresAt: null,
          daysRemaining: null,
          features: entitlements.features,
          revokedCount: revokedIds.length,
        },
        result: { valid: true },
      };
    }
    const entitlements = resolvePlanEntitlements('trial');
    return {
      snapshot: {
        enforced: true,
        valid: false,
        code: 'missing',
        reason: 'برنامه فعال نشده است. کد لایسنس معتبر وارد کنید یا درخواست لایسنس آزمایشی ۷ روزه بدهید.',
        hwidCode,
        hwidHash,
        plan: 'trial',
        normalizedPlan: 'trial',
        entitlements,
        customer: '',
        licenseId: '',
        issuedAt: null,
        expiresAt: null,
        daysRemaining: 0,
        features: [],
        revokedCount: revokedIds.length,
      },
      result: { valid: false, code: 'missing', reason: 'کد لایسنس وارد نشده است.' },
    };
  }

  if (!trust) {
    return {
      snapshot: {
        enforced,
        valid: false,
        code: 'malformed',
        reason: 'فایل کلید عمومی لایسنس (license-public.json) یافت نشد.',
        hwidCode,
        hwidHash,
        plan: 'trial',
        normalizedPlan: 'trial',
        entitlements: resolvePlanEntitlements('trial'),
        customer: '',
        licenseId: '',
        issuedAt: null,
        expiresAt: null,
        daysRemaining: 0,
        features: [],
        revokedCount: revokedIds.length,
      },
      result: { valid: false, code: 'malformed', reason: 'فایل کلید عمومی لایسنس یافت نشد.' },
    };
  }

  const highWater = readHighWaterTimestamp(hwidHash);
  const verification = verifyLicenseToken(token, {
    publicKeyPem: trust.licensePublicKey,
    expectedHwidHash: hwidHash,
    revokedIds,
    highWaterTimestampMs: highWater,
  });

  if (verification.valid && verification.payload) {
    writeHighWaterTimestamp(Date.now(), hwidHash);
    const normalizedPlan = normalizePlanId(verification.payload.plan);
    const entitlements = resolvePlanEntitlements(verification.payload.plan, verification.payload.features);
    const expiringSoon = isLicenseExpiringSoon(verification.daysRemaining);
    const expiringAlert = expiringSoon
      ? `تنها ${verification.daysRemaining} روز تا پایان اعتبار لایسنس باقی مانده است؛ برای جلوگیری از توقف کار تمدید کنید.`
      : '';
    const lastOnlineCheckAt = readLastOnlineCheckAt();
    const graceInfo = computeOfflineGrace(lastOnlineCheckAt);
    return {
      snapshot: {
        enforced,
        valid: true,
        code: 'active',
        reason: 'لایسنس معتبر و متصل به این سخت‌افزار است.',
        hwidCode,
        hwidHash,
        plan: verification.payload.plan,
        normalizedPlan,
        entitlements,
        customer: verification.payload.customer,
        licenseId: verification.payload.lid,
        issuedAt: verification.payload.issuedAt,
        expiresAt: verification.payload.expiresAt,
        daysRemaining: verification.daysRemaining ?? null,
        expiringSoon,
        expiringAlert,
        offlineGraceActive: graceInfo.active,
        offlineGraceDaysRemaining: graceInfo.daysRemaining,
        lastOnlineCheckAt,
        features: entitlements.features,
        revokedCount: revokedIds.length,
      },
      result: verification,
    };
  }

  const fallbackPlan = verification.payload?.plan ?? 'trial';
  const mappedCode = verification.code ?? 'invalid-signature';
  return {
    snapshot: {
      enforced,
      valid: false,
      code: mappedCode,
      reason: verification.reason || LICENSE_ERROR_MESSAGES_FA[mappedCode] || 'لایسنس معتبر نیست.',
      hwidCode,
      hwidHash,
      plan: fallbackPlan,
      normalizedPlan: normalizePlanId(fallbackPlan),
      entitlements: resolvePlanEntitlements(fallbackPlan),
      customer: verification.payload?.customer ?? '',
      licenseId: verification.payload?.lid ?? '',
      issuedAt: verification.payload?.issuedAt ?? null,
      expiresAt: verification.payload?.expiresAt ?? null,
      daysRemaining: verification.daysRemaining ?? 0,
      expiringSoon: false,
      features: [],
      revokedCount: revokedIds.length,
    },
    result: verification,
  };
}

export function activateLicenseToken(rawToken: string, options?: {
  trustOverride?: LicenseTrustConfig | null;
  enforceOverride?: boolean;
}): LicenseStatusSnapshot {
  const clean = rawToken.trim();
  const evaluation = evaluateCurrentLicense({
    tokenOverride: clean,
    trustOverride: options?.trustOverride,
    enforceOverride: true,
  });
  if (!evaluation.result.valid) {
    throw new Error(evaluation.result.reason || 'کد لایسنس معتبر نیست.');
  }
  const path = licenseFilePath();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, clean, 'utf8');
  return evaluateCurrentLicense({
    tokenOverride: clean,
    trustOverride: options?.trustOverride,
    enforceOverride: options?.enforceOverride,
  }).snapshot;
}

export function clearStoredLicense(): void {
  const path = licenseFilePath();
  if (existsSync(path)) {
    writeFileSync(path, '', 'utf8');
  }
}

export function licenseMetaPath(): string {
  return join(resolveLicenseDataDir(), '.lr-license-meta.json');
}

export function readLastOnlineCheckAt(): string | null {
  const path = licenseMetaPath();
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { lastOnlineCheckAt?: unknown };
    return typeof parsed?.lastOnlineCheckAt === 'string' ? parsed.lastOnlineCheckAt : null;
  } catch {
    return null;
  }
}

export function recordOnlineLicenseCheck(iso = new Date().toISOString()): void {
  writeFileAtomic(licenseMetaPath(), JSON.stringify({ lastOnlineCheckAt: iso }, null, 2));
}

export function computeOfflineGrace(
  lastOnlineCheckAt: string | null,
  graceDays = DEFAULT_OFFLINE_GRACE_DAYS,
  nowMs = Date.now(),
): { active: boolean; daysRemaining: number } {
  if (!lastOnlineCheckAt) {
    return { active: true, daysRemaining: graceDays };
  }
  const lastMs = Date.parse(lastOnlineCheckAt);
  if (!Number.isFinite(lastMs)) {
    return { active: true, daysRemaining: graceDays };
  }
  const elapsedDays = Math.max(0, (nowMs - lastMs) / 86_400_000);
  const remaining = Math.max(0, Math.ceil(graceDays - elapsedDays));
  return { active: elapsedDays <= graceDays, daysRemaining: remaining };
}

export interface LocalHwidResetTicket {
  ticketId: string;
  licenseId: string;
  newHwidCode: string;
  newHwidHash: string;
  reason: string;
  createdAt: string;
  status: 'pending' | 'submitted' | 'approved' | 'rejected';
}

export function hwidResetTicketsPath(): string {
  return join(resolveLicenseDataDir(), 'hwid-reset-requests.json');
}

export function createLocalHwidResetRequest(reason: string, licenseId = ''): LocalHwidResetTicket {
  const { hwidCode, hwidHash } = getMachineHwid();
  const ticket: LocalHwidResetTicket = {
    ticketId: `HWR-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(3).toString('hex').toUpperCase()}`,
    licenseId: String(licenseId || '').trim().slice(0, 64),
    newHwidCode: hwidCode,
    newHwidHash: hwidHash,
    reason: String(reason || '').replace(/\s+/g, ' ').trim().slice(0, 300),
    createdAt: new Date().toISOString(),
    status: 'pending',
  };
  const existing = listLocalHwidResetRequests();
  writeFileAtomic(hwidResetTicketsPath(), JSON.stringify([ticket, ...existing].slice(0, 50), null, 2));
  return ticket;
}

export function listLocalHwidResetRequests(): LocalHwidResetTicket[] {
  const path = hwidResetTicketsPath();
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    return Array.isArray(parsed) ? (parsed as LocalHwidResetTicket[]) : [];
  } catch {
    return [];
  }
}

export function installLicenseMiddleware(
  app: express.Express,
  options?: { trustOverride?: LicenseTrustConfig | null; enforceOverride?: boolean },
): void {
  app.use('/api', (req, res, next) => {
    if (
      req.path === '/health' ||
      req.path === '/runtime' ||
      req.path.startsWith('/license') ||
      req.path.startsWith('/billing') ||
      req.path.startsWith('/setup') ||
      req.path.startsWith('/desktop')
    ) {
      return next();
    }
    const { snapshot } = evaluateCurrentLicense(options);
    if (!snapshot.valid && snapshot.enforced) {
      return res.status(402).json({
        error: snapshot.reason || 'برای استفاده از برنامه، لایسنس معتبر را فعال کنید.',
        code: 'LICENSE_REQUIRED',
        license: snapshot,
      });
    }
    next();
  });

  app.get('/api/license/hwid-reset-requests', (_req, res) => {
    res.json({ requests: listLocalHwidResetRequests() });
  });

  app.post('/api/license/hwid-reset-request', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const reason = String(body.reason ?? '').trim();
    if (reason.length < 5) {
      return res.status(400).json({ error: 'علت تغییر سخت‌افزار را کوتاه بنویسید (حداقل ۵ حرف).' });
    }
    const current = evaluateCurrentLicense(options).snapshot;
    const licenseId = String(body.licenseId ?? current.licenseId ?? '').trim();
    const ticket = createLocalHwidResetRequest(reason, licenseId);
    res.status(201).json({
      ticket,
      message: 'درخواست انتقال HWID ثبت شد. کد تیکت و شناسه سخت‌افزاری جدید را برای تأیید ادمین ارسال کنید.',
    });
  });
}
