import { createHash } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type express from 'express';
import { parseClampedInt } from '../shared/security.js';
import {
  createCampaign,
  createProject,
  createRun,
  dashboard,
  db,
  getCampaign,
  getRateLimitConfig,
  getRun,
  listLeads,
  persistDatabase,
  updateLeadNote,
  updateLeadStatus,
} from './db.js';
import { startRun } from './crawler.js';
import { saveManualLead } from './business-intake.js';
import { buildSourceSearchUrl, normalizeCity, normalizeTopic, sourceCatalog } from './source-catalog.js';
import { validatePublicUrl } from './policy.js';
import { getBridgeSnapshot, isRemoteBridgeActionAllowed, sendBridgeCommand } from './extension-bridge.js';
import { getAgentApiKeyStatus, rotateAgentApiKey } from './agent-api.js';
import { normalizeIranMobile, renderOutreachMessage, type MessengerPlatform } from '../shared/outreach.js';
import { assertValidPlatform, createOutreachCampaign, getOutreachCampaign, isPhoneBlacklisted } from './outreach-db.js';
import { startOutreachCampaign } from './outreach-worker.js';
import type { BuiltInSourceId, Lead } from '../shared/types.js';

export type CloudRelayConfig = {
  enabled: boolean;
  cloudUrl: string;
  cloudApiKey: string;
  privacyConsentAccepted?: boolean;
  privacyConsentAt?: string | null;
};

export type CloudRelayStatus = CloudRelayConfig & {
  connected: boolean;
  lastSyncAt: string | null;
  lastError: string;
  executedCount: number;
};

export type TunnelStatus = {
  running: boolean;
  starting: boolean;
  url: string;
  error: string;
  binaryReady: boolean;
};

const RELAY_SETTING_KEY = 'cloud_relay_config';
const companionBase = () => `http://127.0.0.1:${Number(process.env.COMPANION_PORT ?? 4311)}`;
const companionHeaders = (): Record<string, string> => {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (process.env.LEAD_RADAR_COMPANION_TOKEN) headers['x-companion-token'] = process.env.LEAD_RADAR_COMPANION_TOKEN;
  return headers;
};

let syncTimer: ReturnType<typeof setInterval> | null = null;
let syncingNow = false;
let lastSyncedLeadsHash = '';
let relayRuntime = {
  connected: false,
  lastSyncAt: null as string | null,
  lastError: '',
  executedCount: 0,
};

let tunnelProc: ChildProcess | null = null;
let tunnelState: TunnelStatus = {
  running: false,
  starting: false,
  url: '',
  error: '',
  binaryReady: false,
};

export function getCloudRelayConfig(): CloudRelayConfig {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(RELAY_SETTING_KEY) as
    | { value: string }
    | undefined;
  if (row?.value) {
    try {
      const parsed = JSON.parse(row.value) as Partial<CloudRelayConfig>;
      return {
        enabled: Boolean(parsed.enabled) && Boolean(parsed.privacyConsentAccepted),
        cloudUrl: String(parsed.cloudUrl || 'https://lead-radar-jade.vercel.app').replace(/\/+$/, ''),
        cloudApiKey: String(parsed.cloudApiKey || ''),
        privacyConsentAccepted: Boolean(parsed.privacyConsentAccepted),
        privacyConsentAt: parsed.privacyConsentAt ? String(parsed.privacyConsentAt) : null,
      };
    } catch { /* ignore */ }
  }
  return { enabled: false, cloudUrl: 'https://lead-radar-jade.vercel.app', cloudApiKey: '', privacyConsentAccepted: false, privacyConsentAt: null };
}

export function saveCloudRelayConfig(patch: Partial<CloudRelayConfig>): CloudRelayConfig {
  const current = getCloudRelayConfig();
  const nextUrl = String(patch.cloudUrl ?? current.cloudUrl).trim().replace(/\/+$/, '');
  if (nextUrl) {
    let parsed: URL;
    try {
      parsed = new URL(nextUrl);
    } catch {
      throw new Error('آدرس سرور ابری معتبر نیست.');
    }
    if (parsed.protocol !== 'https:') {
      throw new Error('آدرس سرور ابری باید با https:// شروع شود.');
    }
    validatePublicUrl(nextUrl);
  }
  const nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled;
  const nextConsent = patch.privacyConsentAccepted !== undefined ? Boolean(patch.privacyConsentAccepted) : Boolean(current.privacyConsentAccepted);
  if (nextEnabled && !nextConsent) {
    throw new Error('برای فعال‌سازی همگام‌سازی ابری، ابتدا باید هشدار حریم خصوصی و ارسال اطلاعات سرنخ‌ها به سرور خارجی را صریحاً تأیید کنید.');
  }
  const next: CloudRelayConfig = {
    enabled: nextEnabled,
    cloudUrl: nextUrl || 'https://lead-radar-jade.vercel.app',
    cloudApiKey: patch.cloudApiKey !== undefined ? String(patch.cloudApiKey).trim() : current.cloudApiKey,
    privacyConsentAccepted: nextConsent,
    privacyConsentAt: nextConsent ? (current.privacyConsentAt || new Date().toISOString()) : null,
  };
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(RELAY_SETTING_KEY, JSON.stringify(next));
  lastSyncedLeadsHash = '';
  return next;
}

export function getCloudRelayStatus(): CloudRelayStatus {
  const cfg = getCloudRelayConfig();
  return {
    ...cfg,
    cloudApiKey: cfg.cloudApiKey ? `${cfg.cloudApiKey.slice(0, 12)}…` : '',
    ...relayRuntime,
  };
}

async function executeCloudCommand(cmd: { id: string; type: string; payload: Record<string, unknown> }): Promise<unknown> {
  const b = cmd.payload ?? {};
  if (cmd.type === 'create_lead') {
    const res = saveManualLead(db, {
      title: String(b.title ?? ''),
      phone: String(b.phone ?? ''),
      city: String(b.city ?? ''),
      category: String(b.category ?? ''),
      url: String(b.url ?? 'https://lead-radar.local/cloud'),
      source: String(b.source ?? 'generic'),
      address: String(b.address ?? ''),
      website: String(b.website ?? ''),
      description: String(b.description ?? ''),
      confirmed: true,
    });
    await persistDatabase();
    return res;
  }

  if (cmd.type === 'update_lead') {
    const id = parseClampedInt(b.id, 0, 1, 1_000_000_000);
    if (!id) throw new Error('شناسه سرنخ نامعتبر است.');
    const allowed: Lead['status'][] = ['new', 'qualified', 'contacted', 'excluded'];
    const rawStatus = b.status !== undefined ? String(b.status) : undefined;
    if (rawStatus !== undefined && !allowed.includes(rawStatus as Lead['status'])) {
      throw new Error('وضعیت سرنخ نامعتبر است.');
    }
    const status = rawStatus as Lead['status'] | undefined;
    const note = typeof b.note === 'string' ? b.note : undefined;
    const ok = status !== undefined ? updateLeadStatus(id, status, note) : updateLeadNote(id, note ?? '');
    if (ok) await persistDatabase();
    return { ok };
  }

  if (cmd.type === 'scrape_topic') {
    const topic = normalizeTopic(b.topic);
    const city = normalizeCity(b.city);
    const allowed = new Set<string>(sourceCatalog.filter((s) => s.access === 'public-phone').map((s) => s.id));
    const requested: string[] = Array.isArray(b.sources) ? b.sources.map(String) : [...allowed];
    const sourceIds = [...new Set(requested.filter((s): s is BuiltInSourceId => allowed.has(s)))];
    if (!sourceIds.length) throw new Error('منبع عمومی معتبری انتخاب نشده است.');
    const cfg = getRateLimitConfig();
    const campaign = createCampaign({ topic, city, region: '', sources: sourceIds });
    const runs = sourceIds.map((sourceId) => {
      const src = sourceCatalog.find((item) => item.id === sourceId)!;
      const targetUrl = validatePublicUrl(buildSourceSearchUrl(sourceId, topic, city)).toString();
      const proj = createProject({
        campaignId: campaign.id,
        name: `${topic} • ${src.label}`,
        targetUrl,
        source: sourceId,
        city: city === 'کل ایران' ? '' : city,
        keywords: [topic],
        maxPages: parseClampedInt(b.maxPages, cfg.maxPagesPerJob, 1, 100),
        delayMs: cfg.crawlDelayMs,
      });
      const run = createRun(proj.id);
      startRun(run.id);
      return getRun(run.id)!;
    });
    return { campaign: getCampaign(campaign.id), runs };
  }

  if (cmd.type === 'scrape_url') {
    const targetUrl = validatePublicUrl(String(b.url ?? '')).toString();
    const cfg = getRateLimitConfig();
    const proj = createProject({
      name: String(b.name ?? 'Cloud Agent Scrape').slice(0, 100),
      targetUrl,
      source: 'auto',
      city: String(b.city ?? '').slice(0, 80),
      keywords: Array.isArray(b.keywords) ? b.keywords.map(String) : [],
      maxPages: parseClampedInt(b.maxPages, cfg.maxPagesPerJob, 1, 100),
      delayMs: cfg.crawlDelayMs,
    });
    const run = createRun(proj.id);
    startRun(run.id);
    await persistDatabase();
    return { project: proj, run: getRun(run.id) };
  }

  if (cmd.type === 'browser_command') {
    const action = String(b.action ?? '');
    const payload = (b.payload && typeof b.payload === 'object' && !Array.isArray(b.payload) ? b.payload : {}) as Record<string, unknown>;
    if (!isRemoteBridgeActionAllowed(action)) throw new Error('فرمان افزونه نامعتبر یا برای کنترل از راه دور غیرمجاز است.');
    return await sendBridgeCommand(action, payload);
  }

  if (cmd.type === 'outreach_send_one') {
    const platform = assertValidPlatform(b.platform ?? 'whatsapp');
    const phone = normalizeIranMobile(String(b.phone ?? ''));
    if (!phone) throw new Error('شماره موبایل معتبر نیست.');
    if (isPhoneBlacklisted(phone)) throw new Error('این شماره در لیست سیاه / لغو اشتراک قرار دارد.');
    if (b.firstMessageApproved !== true) throw new Error('برای ارسال مستقیم از راه دور، تأیید انسانی پیام اول الزامی است.');
    const rendered = renderOutreachMessage(String(b.message ?? ''), {
      title: String(b.title ?? ''),
      city: String(b.city ?? ''),
      category: String(b.category ?? ''),
      phone,
    });
    const res = await fetch(`${companionBase()}/api/messengers/${encodeURIComponent(platform)}/send`, {
      method: 'POST',
      headers: companionHeaders(),
      body: JSON.stringify({ phone, message: rendered, title: String(b.title ?? '') }),
      signal: AbortSignal.timeout(90_000),
    });
    return await res.json();
  }

  if (cmd.type === 'outreach_campaign') {
    const created = createOutreachCampaign({
      name: String(b.name ?? 'Cloud AI Campaign'),
      platform: assertValidPlatform(b.platform || 'whatsapp'),
      templateBody: String(b.templateBody ?? ''),
      recipients: Array.isArray(b.recipients) ? b.recipients : [],
      minDelayMs: b.minDelayMs !== undefined ? parseClampedInt(b.minDelayMs, 18_000, 18_000, 300_000) : undefined,
      maxDelayMs: b.maxDelayMs !== undefined ? parseClampedInt(b.maxDelayMs, 35_000, 18_000, 360_000) : undefined,
      dailyLimit: b.dailyLimit !== undefined ? parseClampedInt(b.dailyLimit, 80, 1, 80) : undefined,
      firstMessageApproved: b.firstMessageApproved === true,
    });
    if (b.autoStart === true) startOutreachCampaign(created.campaign.id);
    return getOutreachCampaign(created.campaign.id);
  }

  throw new Error(`Unknown command type: ${cmd.type}`);
}

export async function runCloudRelayTick(): Promise<void> {
  const cfg = getCloudRelayConfig();
  if (!cfg.enabled || !cfg.cloudApiKey || syncingNow) return;
  syncingNow = true;
  try {
    const rawLeads = listLeads({ limit: 800 });
    // Strip heavy optional descriptions when keeping heartbeat safely under 1 MB limit
    const compactLeads = rawLeads.map((l) => ({
      id: l.id, projectId: l.projectId, source: l.source, title: l.title, phone: l.phone,
      phoneMasked: l.phoneMasked, city: l.city, category: l.category, url: l.url,
      score: l.score, status: l.status, isBusiness: l.isBusiness, discoveredAt: l.discoveredAt,
      note: (l.note || '').slice(0, 240),
    }));
    const leadsJson = JSON.stringify(compactLeads);
    const leadsHash = createHash('sha256').update(leadsJson).digest('hex');
    const shouldSendLeads = leadsHash !== lastSyncedLeadsHash && Buffer.byteLength(leadsJson, 'utf8') < 850_000;

    let messengers: unknown[] = [];
    try {
      const mRes = await fetch(`${companionBase()}/api/messengers/status`, { headers: companionHeaders(), signal: AbortSignal.timeout(2000) });
      if (mRes.ok) messengers = ((await mRes.json()) as { platforms?: unknown[] }).platforms ?? [];
    } catch { /* ignore */ }

    const hb = await fetch(`${cfg.cloudUrl}/api/bridge-sync/heartbeat`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${cfg.cloudApiKey}`,
      },
      body: JSON.stringify({
        ...(shouldSendLeads ? { leads: compactLeads } : {}),
        leadsCount: rawLeads.length,
        bridgeConnected: getBridgeSnapshot().connected,
        messengers,
        dashboard: dashboard().stats,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!hb.ok) {
      relayRuntime.connected = false;
      relayRuntime.lastError = `HTTP ${hb.status}`;
      return;
    }

    if (shouldSendLeads) lastSyncedLeadsHash = leadsHash;
    const data = (await hb.json()) as { commands?: Array<{ id: string; type: string; payload: Record<string, unknown> }> };
    relayRuntime.connected = true;
    relayRuntime.lastSyncAt = new Date().toISOString();
    relayRuntime.lastError = '';

    for (const cmd of data.commands ?? []) {
      try {
        const result = await executeCloudCommand(cmd);
        const done = await fetch(`${cfg.cloudUrl}/api/bridge-sync/complete`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.cloudApiKey}` },
          body: JSON.stringify({ commandId: cmd.id, status: 'completed', result }),
          signal: AbortSignal.timeout(10_000),
        });
        if (done.ok) relayRuntime.executedCount++;
      } catch (err) {
        await fetch(`${cfg.cloudUrl}/api/bridge-sync/complete`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.cloudApiKey}` },
          body: JSON.stringify({
            commandId: cmd.id,
            status: 'failed',
            error: err instanceof Error ? err.message : 'اجرای دستور ناموفق بود.',
          }),
          signal: AbortSignal.timeout(10_000),
        }).catch(() => {});
      }
    }
  } catch (err) {
    relayRuntime.connected = false;
    relayRuntime.lastError = err instanceof Error ? err.message : 'خطا در اتصال ابری';
  } finally {
    syncingNow = false;
  }
}

export function startCloudRelayScheduler(): void {
  if (process.env.VITEST || syncTimer) return;
  syncTimer = setInterval(() => {
    void runCloudRelayTick();
  }, 4500);
  syncTimer.unref();
}

function cloudflaredPath(): string {
  const base = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'LeadRadar', 'tools') : resolve('data/tools');
  return join(base, process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
}

async function ensureCloudflaredBinary(): Promise<string> {
  const localBin = cloudflaredPath();
  if (existsSync(localBin)) return localBin;
  if (process.platform !== 'win32') throw new Error('دانلود خودکار cloudflared فقط روی ویندوز فعال است.');
  mkdirSync(resolve(localBin, '..'), { recursive: true });
  const res = await fetch('https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe', {
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error('دریافت cloudflared از گیت‌هاب ممکن نشد.');
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length < 5_000_000 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) {
    throw new Error('فایل دریافت‌شدهٔ cloudflared معتبر نیست.');
  }
  const tmpPath = `${localBin}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmpPath, bytes);
  renameSync(tmpPath, localBin);
  return localBin;
}

export function getTunnelStatus(): TunnelStatus {
  return { ...tunnelState, binaryReady: existsSync(cloudflaredPath()) };
}

export async function startCloudflareTunnel(port: number): Promise<TunnelStatus> {
  if (tunnelProc && (tunnelState.running || tunnelState.starting)) return getTunnelStatus();

  // Ensure local Agent API Key is set before exposing localhost to the public internet
  let generatedKey = '';
  if (!getAgentApiKeyStatus().configured) {
    generatedKey = rotateAgentApiKey().apiKey;
  }

  tunnelState = { running: false, starting: true, url: '', error: '', binaryReady: existsSync(cloudflaredPath()) };
  const bin = await ensureCloudflaredBinary();
  tunnelState.binaryReady = true;

  return await new Promise<TunnelStatus>((resolvePromise, rejectPromise) => {
    const proc = spawn(bin, ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    tunnelProc = proc;
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        tunnelState.starting = false;
        tunnelState.error = 'زمان انتظار دریافت آدرس تونل به پایان رسید.';
        try { proc.kill(); } catch { /* ignore */ }
        tunnelProc = null;
        rejectPromise(new Error(tunnelState.error));
      }
    }, 25_000);

    proc.once('error', (err) => {
      tunnelProc = null;
      tunnelState.running = false;
      tunnelState.starting = false;
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        tunnelState.error = `اجرای cloudflared ممکن نشد: ${err.message}`;
        rejectPromise(new Error(tunnelState.error));
      }
    });

    const onChunk = (raw: Buffer) => {
      const text = raw.toString('utf8');
      const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        tunnelState.running = true;
        tunnelState.starting = false;
        tunnelState.url = match[0];
        tunnelState.error = '';
        resolvePromise({ ...getTunnelStatus(), ...(generatedKey ? { generatedApiKey: generatedKey } : {}) } as TunnelStatus);
      }
    };

    proc.stdout?.on('data', onChunk);
    proc.stderr?.on('data', onChunk);
    proc.once('exit', (code) => {
      tunnelProc = null;
      tunnelState.running = false;
      tunnelState.starting = false;
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        tunnelState.error = `تونل بسته شد (کد ${code ?? -1}).`;
        rejectPromise(new Error(tunnelState.error));
      }
    });
  });
}

export function stopCloudflareTunnel(): TunnelStatus {
  if (tunnelProc) {
    try { tunnelProc.kill(); } catch { /* ignore */ }
    tunnelProc = null;
  }
  tunnelState = { ...tunnelState, running: false, starting: false, url: '' };
  return getTunnelStatus();
}

export function installCloudRelayRoutes(app: express.Express, port: number): void {
  app.get('/api/v1/cloud-relay', (_req, res) => res.json(getCloudRelayStatus()));
  app.post('/api/v1/cloud-relay', async (req, res) => {
    try {
      const next = saveCloudRelayConfig(req.body ?? {});
      await persistDatabase();
      if (next.enabled && next.cloudApiKey) void runCloudRelayTick();
      res.json(getCloudRelayStatus());
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تنظیم همگام‌سازی ابری ممکن نشد.' });
    }
  });

  app.get('/api/v1/tunnel/status', (_req, res) => res.json(getTunnelStatus()));
  app.post('/api/v1/tunnel/start', async (_req, res) => {
    try {
      res.json(await startCloudflareTunnel(port));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'راه‌اندازی تونل ممکن نشد.' });
    }
  });
  app.post('/api/v1/tunnel/stop', (_req, res) => res.json(stopCloudflareTunnel()));
}
