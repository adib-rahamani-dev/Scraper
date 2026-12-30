import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { APP_VERSION } from '../shared/app-version.js';
import { parseClampedInt } from '../shared/security.js';
import {
  bulkUpdateLeadsStatus,
  createCampaign,
  createProject,
  createRun,
  dashboard,
  db,
  deleteLeadsByIds,
  getCampaign,
  getRateLimitConfig,
  getRun,
  listLeads,
  listRuns,
  persistDatabase,
  setProjectStatus,
  updateLeadNote,
  updateLeadStatus,
  updateRun,
} from './db.js';
import { cancelRun, startRun } from './crawler.js';
import { validatePublicUrl } from './policy.js';
import { buildSourceSearchUrl, normalizeCity, normalizeTopic, sourceCatalog } from './source-catalog.js';
import { getBridgeSnapshot, isRemoteBridgeActionAllowed, sendBridgeCommand } from './extension-bridge.js';
import { evaluateCurrentLicense } from './license-guard.js';
import { getAutoUpdateState } from './auto-updater.js';
import {
  MESSENGER_PLATFORMS,
  normalizeIranMobile,
  renderOutreachMessage,
  type MessengerPlatform,
} from '../shared/outreach.js';
import {
  assertValidPlatform,
  createOutreachCampaign,
  getOutreachCampaign,
  isPhoneBlacklisted,
  listOutreachCampaigns,
  outreachSummaryStats,
} from './outreach-db.js';
import {
  cancelOutreachCampaign,
  pauseOutreachCampaign,
  startOutreachCampaign,
} from './outreach-worker.js';
import { enrichBusinessLeads, saveManualLead } from './business-intake.js';
import type { BuiltInSourceId, Lead } from '../shared/types.js';

const AGENT_KEY_SETTING = 'agent_api_key_sha256';
const AGENT_ENABLED_SETTING = 'agent_api_enabled';
const companionBase = () => `http://127.0.0.1:${Number(process.env.COMPANION_PORT ?? 4311)}`;
const companionHeaders = (): Record<string, string> => {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (process.env.LEAD_RADAR_COMPANION_TOKEN) headers['x-companion-token'] = process.env.LEAD_RADAR_COMPANION_TOKEN;
  return headers;
};

function equalSha256Hex(a: string, b: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(a) || !/^[0-9a-f]{64}$/i.test(b)) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

function hashKey(raw: string): string {
  return createHash('sha256').update(raw.trim()).digest('hex');
}

export function getAgentApiEnabled(): boolean {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(AGENT_ENABLED_SETTING) as
    | { value: string }
    | undefined;
  return row?.value === '1';
}

export function setAgentApiEnabled(enabled: boolean): boolean {
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(AGENT_ENABLED_SETTING, enabled ? '1' : '0');
  return enabled;
}

export function getAgentApiKeyStatus(): { enabled: boolean; configured: boolean; hint: string } {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(AGENT_KEY_SETTING) as
    | { value: string }
    | undefined;
  const val = row?.value?.trim() ?? '';
  return { enabled: getAgentApiEnabled(), configured: Boolean(val), hint: val ? `sha256:${val.slice(0, 8)}…` : '' };
}

export function rotateAgentApiKey(): { apiKey: string; hint: string } {
  const apiKey = `lr_agent_${randomBytes(24).toString('hex')}`;
  const hash = hashKey(apiKey);
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(AGENT_KEY_SETTING, hash);
  return { apiKey, hint: `sha256:${hash.slice(0, 8)}…` };
}

export function clearAgentApiKey(): void {
  db.prepare('DELETE FROM app_settings WHERE key = ?').run(AGENT_KEY_SETTING);
}

function isAgentAuthorized(req: express.Request): boolean {
  const status = getAgentApiKeyStatus();
  if (!status.configured) {
    // Hard-lock A4: local REST API is NEVER open without a valid API key.
    return false;
  }
  const headerAuth = String(req.headers.authorization ?? '');
  const bearer = headerAuth.startsWith('Bearer ') ? headerAuth.slice(7).trim() : '';
  const xKey = String(req.headers['x-api-key'] ?? '').trim();
  const submitted = bearer || xKey;
  if (!submitted) return false;
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(AGENT_KEY_SETTING) as
    | { value: string }
    | undefined;
  if (!row?.value) return false;
  const submittedHash = hashKey(submitted);
  return equalSha256Hex(submittedHash, row.value.trim());
}

export function buildOpenApiSpec(baseUrl = 'http://127.0.0.1:4300') {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Lead Radar Studio — Full Agent & Automation API',
      version: APP_VERSION,
      description:
        'Complete REST API for external AI agents and automation tools to search/scrape leads, manage CRM pipeline, control the Chrome extension bridge, and automate multi-messenger outreach (WhatsApp, Telegram, Eitaa, Bale, Rubika).',
    },
    servers: [{ url: `${baseUrl}/api/v1` }],
    components: {
      securitySchemes: {
        BearerAuth: { type: 'http', scheme: 'bearer' },
        ApiKeyAuth: { type: 'apiKey', in: 'header', name: 'x-api-key' },
      },
    },
    paths: {
      '/capabilities': { get: { summary: 'System health, license, Chrome bridge & messenger status' } },
      '/analytics/summary': { get: { summary: 'Dashboard KPIs, funnel & outreach summary' } },
      '/leads': {
        get: { summary: 'List & filter leads (search, source, city, status, minScore, phoneOnly, limit)' },
        post: { summary: 'Create or upsert a single lead' },
      },
      '/leads/bulk': { post: { summary: 'Bulk import up to 1000 leads' } },
      '/leads/{id}': {
        patch: { summary: 'Update lead CRM status or note' },
        delete: { summary: 'Delete a lead by ID' },
      },
      '/leads/bulk-status': { post: { summary: 'Bulk update lead statuses' } },
      '/scrape/topic': { post: { summary: 'Launch a multi-source public topic scraping campaign' } },
      '/scrape/url': { post: { summary: 'Create and run a custom URL scraper job' } },
      '/scrape/runs': { get: { summary: 'List scraper runs' } },
      '/scrape/runs/{id}': { get: { summary: 'Get run progress & details' } },
      '/scrape/runs/{id}/cancel': { post: { summary: 'Cancel an active run' } },
      '/browser/status': { get: { summary: 'Get Chrome Extension WebSocket bridge status' } },
      '/browser/command': { post: { summary: 'Send command to Chrome Extension (search, stop, resume, etc.)' } },
      '/outreach/platforms': { get: { summary: 'List supported messengers & login state' } },
      '/outreach/browser/{platform}/open': { post: { summary: 'Open messenger web window for QR/OTP login' } },
      '/outreach/send-one': { post: { summary: 'Send a single rendered message immediately via messenger web' } },
      '/outreach/campaigns': {
        get: { summary: 'List outreach campaigns' },
        post: { summary: 'Create (and optionally autoStart) a bulk outreach campaign' },
      },
      '/outreach/campaigns/{id}': { get: { summary: 'Get outreach campaign & per-recipient statuses' } },
      '/outreach/campaigns/{id}/start': { post: { summary: 'Start or resume an outreach campaign' } },
      '/outreach/campaigns/{id}/pause': { post: { summary: 'Pause a running outreach campaign' } },
      '/outreach/campaigns/{id}/cancel': { post: { summary: 'Cancel an outreach campaign' } },
    },
  };
}

export function installAgentApi(app: express.Express, isPanelAuthenticated?: (req: express.Request) => boolean): void {
  app.get('/api/openapi.json', (req, res) => {
    const proto = req.protocol || 'http';
    const host = req.get('host') || '127.0.0.1:4300';
    res.json(buildOpenApiSpec(`${proto}://${host}`));
  });

  // Panel-facing key & opt-in management (covered by panel auth/license)
  app.get('/api/v1/key', (_req, res) => res.json(getAgentApiKeyStatus()));
  app.post('/api/v1/key', async (req, res) => {
    if (typeof req.body?.enabled === 'boolean') {
      setAgentApiEnabled(req.body.enabled);
      await persistDatabase();
    }
    res.json(getAgentApiKeyStatus());
  });
  app.post('/api/v1/key/rotate', async (_req, res) => {
    const created = rotateAgentApiKey();
    await persistDatabase();
    res.json({ ...created, enabled: getAgentApiEnabled() });
  });
  app.delete('/api/v1/key', async (_req, res) => {
    clearAgentApiKey();
    setAgentApiEnabled(false);
    await persistDatabase();
    res.json({ enabled: false, configured: false, hint: '' });
  });

  const router = express.Router();

  router.use((req, res, next) => {
    if (!getAgentApiEnabled()) {
      return res.status(403).json({ error: 'API محلی به‌صورت پیش‌فرض خاموش است. ابتدا آن را در بخش تنظیمات فعال کنید و کلید API بسازید.' });
    }
    if (isAgentAuthorized(req) || (isPanelAuthenticated && isPanelAuthenticated(req))) {
      return next();
    }
    return res.status(401).json({ error: 'کلید API ایجنت نامعتبر یا ارسال نشده است. هدر Authorization: Bearer <key> را ارسال کنید.' });
  });

  router.get('/capabilities', async (_req, res) => {
    let messengers: unknown[] = [];
    try {
      const r = await fetch(`${companionBase()}/api/messengers/status`, { headers: companionHeaders(), signal: AbortSignal.timeout(2500) });
      if (r.ok) messengers = ((await r.json()) as { platforms?: unknown[] }).platforms ?? [];
    } catch { /* companion optional */ }
    res.json({
      service: 'lead-radar-pro',
      version: APP_VERSION,
      license: evaluateCurrentLicense().snapshot,
      update: getAutoUpdateState(),
      bridge: getBridgeSnapshot(),
      rateLimit: getRateLimitConfig(),
      messengers: messengers.length ? messengers : MESSENGER_PLATFORMS.map((m) => ({ platform: m.id, label: m.label, state: 'unknown' })),
      sources: sourceCatalog,
    });
  });

  router.get('/analytics/summary', (_req, res) => {
    res.json({
      dashboard: dashboard(),
      outreach: outreachSummaryStats(),
    });
  });

  router.get('/leads', (req, res) => {
    const limit = parseClampedInt(req.query.limit, 200, 1, 10_000);
    const offset = parseClampedInt(req.query.offset, 0, 0, 1_000_000);
    const minScore = parseClampedInt(req.query.minScore, 0, 0, 100);
    const phoneOnly = req.query.phoneOnly === '1' || req.query.phoneOnly === 'true';
    const city = String(req.query.city ?? '').trim();
    const source = String(req.query.source ?? '').trim();
    const category = String(req.query.category ?? '').trim();

    let rows = enrichBusinessLeads(db, listLeads({
      search: String(req.query.search ?? ''),
      status: req.query.status ? String(req.query.status) : undefined,
      limit: 100_000,
    }));
    if (city) rows = rows.filter((l) => l.city === city);
    if (source) rows = rows.filter((l) => l.source === source);
    if (category) rows = rows.filter((l) => l.category === category);
    if (phoneOnly) rows = rows.filter((l) => Boolean(l.phone?.trim()));
    if (minScore > 0) rows = rows.filter((l) => l.score >= minScore);

    res.json({
      total: rows.length,
      limit,
      offset,
      items: rows.slice(offset, offset + limit),
    });
  });

  router.post('/leads', async (req, res) => {
    try {
      const body = req.body ?? {};
      const result = saveManualLead(db, {
        title: String(body.title ?? ''),
        phone: String(body.phone ?? ''),
        city: String(body.city ?? ''),
        category: String(body.category ?? ''),
        url: String(body.url ?? 'https://lead-radar.local/agent'),
        source: String(body.source ?? 'generic'),
        address: String(body.address ?? ''),
        website: String(body.website ?? ''),
        description: String(body.description ?? ''),
        confirmed: true,
      });
      await persistDatabase();
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ثبت سرنخ ممکن نشد.' });
    }
  });

  router.post('/leads/bulk', async (req, res) => {
    const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 1000) : [];
    if (!items.length) return res.status(400).json({ error: 'آرایه items خالی است.' });
    let saved = 0;
    const errors: Array<{ index: number; error: string }> = [];
    for (let i = 0; i < items.length; i++) {
      try {
        const b = items[i] as Record<string, unknown>;
        saveManualLead(db, {
          title: String(b.title ?? ''),
          phone: String(b.phone ?? ''),
          city: String(b.city ?? ''),
          category: String(b.category ?? ''),
          url: String(b.url ?? 'https://lead-radar.local/agent'),
          source: String(b.source ?? 'generic'),
          address: String(b.address ?? ''),
          website: String(b.website ?? ''),
          description: String(b.description ?? ''),
          confirmed: true,
        });
        saved++;
      } catch (err) {
        errors.push({ index: i, error: err instanceof Error ? err.message : 'خطا' });
      }
    }
    await persistDatabase();
    res.status(201).json({ ok: true, saved, failed: errors.length, errors: errors.slice(0, 20) });
  });

  router.patch('/leads/:id', async (req, res) => {
    const id = Number(req.params.id);
    const allowed: Lead['status'][] = ['new', 'qualified', 'contacted', 'excluded'];
    const status = req.body?.status as Lead['status'] | undefined;
    const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
    if (status !== undefined && !allowed.includes(status)) return res.status(400).json({ error: 'وضعیت نامعتبر است.' });
    if (status === undefined && note === undefined) return res.status(400).json({ error: 'تغییری ارسال نشده است.' });
    const updated = status !== undefined ? updateLeadStatus(id, status, note) : updateLeadNote(id, note!);
    if (updated) await persistDatabase();
    res.status(updated ? 200 : 404).json(updated ? { ok: true } : { error: 'سرنخ پیدا نشد.' });
  });

  router.delete('/leads/:id', async (req, res) => {
    const changed = deleteLeadsByIds([Number(req.params.id)]);
    await persistDatabase();
    res.status(changed ? 200 : 404).json(changed ? { ok: true, deleted: changed } : { error: 'سرنخ پیدا نشد.' });
  });

  router.post('/leads/bulk-status', async (req, res) => {
    const allowed: Lead['status'][] = ['new', 'qualified', 'contacted', 'excluded'];
    const status = req.body?.status as Lead['status'];
    if (!allowed.includes(status)) return res.status(400).json({ error: 'وضعیت نامعتبر است.' });
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : [];
    const changed = bulkUpdateLeadsStatus(ids, status);
    await persistDatabase();
    res.json({ ok: true, changed });
  });

  router.post('/scrape/topic', async (req, res) => {
    try {
      const body = req.body ?? {};
      const topic = normalizeTopic(body.topic);
      const city = normalizeCity(body.city);
      const allowed = new Set<string>(sourceCatalog.filter((s) => s.access === 'public-phone').map((s) => s.id));
      const requested: string[] = Array.isArray(body.sources) ? body.sources.map(String) : [...allowed];
      const sourceIds = [...new Set(requested.filter((s): s is BuiltInSourceId => allowed.has(s)))];
      if (!sourceIds.length) throw new Error('منبع عمومی معتبری انتخاب نشده است.');
      const config = getRateLimitConfig();
      const maxPages = parseClampedInt(body.maxPages, config.maxPagesPerJob, 1, 50);
      const delayMs = parseClampedInt(body.delayMs, config.crawlDelayMs, 15_000, 60_000);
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
          maxPages,
          delayMs,
        });
        const run = createRun(proj.id);
        startRun(run.id);
        return getRun(run.id)!;
      });
      res.status(202).json({ campaign: getCampaign(campaign.id), runs });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'شروع پویش ممکن نشد.' });
    }
  });

  router.post('/scrape/url', async (req, res) => {
    try {
      const body = req.body ?? {};
      const targetUrl = validatePublicUrl(String(body.url ?? '')).toString();
      const name = String(body.name ?? 'Agent URL Scrape').trim().slice(0, 100);
      const keywords = Array.isArray(body.keywords) ? body.keywords.map(String) : [];
      const config = getRateLimitConfig();
      const proj = createProject({
        name,
        targetUrl,
        source: 'auto',
        city: String(body.city ?? '').slice(0, 80),
        keywords,
        maxPages: parseClampedInt(body.maxPages, config.maxPagesPerJob, 1, 50),
        delayMs: parseClampedInt(body.delayMs, config.crawlDelayMs, 15_000, 60_000),
      });
      const run = createRun(proj.id);
      startRun(run.id);
      await persistDatabase();
      res.status(202).json({ project: proj, run: getRun(run.id) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'اجرای لینک ممکن نشد.' });
    }
  });

  router.get('/scrape/runs', (_req, res) => res.json(listRuns()));
  router.get('/scrape/runs/:id', (req, res) => {
    const run = getRun(Number(req.params.id));
    if (!run) return res.status(404).json({ error: 'اجرا پیدا نشد.' });
    res.json(run);
  });
  router.post('/scrape/runs/:id/cancel', async (req, res) => {
    const id = Number(req.params.id);
    let ok = cancelRun(id);
    const run = getRun(id);
    if (!ok && run && ['running', 'queued'].includes(run.status)) {
      updateRun(id, { status: 'cancelled', finishedAt: new Date().toISOString(), message: 'اجرای باقی‌مانده لغو شد' });
      setProjectStatus(run.projectId, 'ready');
      ok = true;
    }
    if (ok) await persistDatabase();
    res.status(ok ? 202 : 409).json({ ok });
  });

  router.get('/browser/status', (_req, res) => res.json(getBridgeSnapshot()));
  router.post('/browser/command', async (req, res) => {
    const action = String(req.body?.action ?? '');
    const payload = (req.body?.payload && typeof req.body.payload === 'object' && !Array.isArray(req.body.payload) ? req.body.payload : {}) as Record<string, unknown>;
    if (!isRemoteBridgeActionAllowed(action)) return res.status(400).json({ error: 'فرمان نامعتبر یا غیرمجاز برای دسترسی از راه دور است.' });
    try {
      res.json({ result: await sendBridgeCommand(action, payload) });
    } catch (err) {
      res.status(503).json({ error: err instanceof Error ? err.message : 'ارتباط با افزونه برقرار نشد.' });
    }
  });

  router.get('/outreach/platforms', async (_req, res) => {
    try {
      const r = await fetch(`${companionBase()}/api/messengers/status`, { headers: companionHeaders(), signal: AbortSignal.timeout(4000) });
      if (r.ok) return res.json(await r.json());
    } catch { /* ignore */ }
    res.json({ platforms: MESSENGER_PLATFORMS });
  });

  router.post('/outreach/browser/:platform/open', async (req, res) => {
    try {
      const platform = assertValidPlatform(req.params.platform);
      const r = await fetch(`${companionBase()}/api/messengers/${encodeURIComponent(platform)}/open`, {
        method: 'POST',
        headers: companionHeaders(),
        body: '{}',
        signal: AbortSignal.timeout(35_000),
      });
      res.status(r.status).json(await r.json().catch(() => ({})));
    } catch (err) {
      if (err instanceof Error && err.message.includes('معتبر نیست')) {
        return res.status(400).json({ error: err.message });
      }
      res.status(503).json({ error: 'همراه مرورگر در دسترس نیست.' });
    }
  });

  router.post('/outreach/send-one', async (req, res) => {
    try {
      const platform = assertValidPlatform(req.body?.platform ?? 'whatsapp');
      const phone = normalizeIranMobile(String(req.body?.phone ?? ''));
      if (!phone) return res.status(400).json({ error: 'شماره موبایل معتبر نیست (09...).' });
      if (isPhoneBlacklisted(phone)) return res.status(403).json({ error: 'این شماره در لیست سیاه / لغو اشتراک قرار دارد.' });
      if (req.body?.firstMessageApproved !== true) {
        return res.status(400).json({ error: 'تأیید انسانی پیام اول (firstMessageApproved: true) الزامی است.' });
      }
      const rawMessage = String(req.body?.message ?? '').trim();
      if (!rawMessage) return res.status(400).json({ error: 'متن پیام الزامی است.' });
      const rendered = renderOutreachMessage(rawMessage, {
        title: String(req.body?.title ?? ''),
        city: String(req.body?.city ?? ''),
        category: String(req.body?.category ?? ''),
        phone,
      });
      const r = await fetch(`${companionBase()}/api/messengers/${encodeURIComponent(platform)}/send`, {
        method: 'POST',
        headers: companionHeaders(),
        body: JSON.stringify({ phone, message: rendered, title: String(req.body?.title ?? '') }),
        signal: AbortSignal.timeout(90_000),
      });
      const payload = (await r.json().catch(() => ({}))) as Record<string, unknown>;
      res.status(r.status).json({ ...payload, renderedMessage: rendered, phone });
    } catch (err) {
      res.status(err instanceof Error && err.message.includes('معتبر نیست') ? 400 : 503).json({ error: err instanceof Error ? err.message : 'ارسال پیام ممکن نشد.' });
    }
  });

  router.get('/outreach/campaigns', (_req, res) => res.json(listOutreachCampaigns()));
  router.get('/outreach/campaigns/:id', (req, res) => {
    const detail = getOutreachCampaign(Number(req.params.id));
    if (!detail) return res.status(404).json({ error: 'کمپین یافت نشد.' });
    res.json(detail);
  });
  router.post('/outreach/campaigns', (req, res) => {
    try {
      const b = req.body ?? {};
      const created = createOutreachCampaign({
        name: String(b.name ?? 'Agent Outreach Campaign'),
        platform: (b.platform || 'whatsapp') as MessengerPlatform,
        templateBody: String(b.templateBody ?? ''),
        recipients: Array.isArray(b.recipients) ? b.recipients : [],
        minDelayMs: b.minDelayMs,
        maxDelayMs: b.maxDelayMs,
        batchSize: b.batchSize,
        batchPauseMs: b.batchPauseMs,
        dailyLimit: b.dailyLimit,
        firstMessageApproved: b.firstMessageApproved === true,
      });
      if (b.autoStart === true) startOutreachCampaign(created.campaign.id);
      res.status(201).json({ ...getOutreachCampaign(created.campaign.id), blacklistedCount: created.blacklistedCount });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ساخت کمپین انجام نشد.' });
    }
  });
  router.post('/outreach/campaigns/:id/start', (req, res) => {
    try {
      const id = Number(req.params.id);
      startOutreachCampaign(id);
      res.json(getOutreachCampaign(id));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'شروع کمپین ممکن نشد.' });
    }
  });
  router.post('/outreach/campaigns/:id/pause', (req, res) => {
    const id = Number(req.params.id);
    if (!pauseOutreachCampaign(id)) return res.status(404).json({ error: 'کمپین یافت نشد.' });
    res.json(getOutreachCampaign(id));
  });
  router.post('/outreach/campaigns/:id/cancel', (req, res) => {
    const id = Number(req.params.id);
    if (!cancelOutreachCampaign(id)) return res.status(404).json({ error: 'کمپین یافت نشد.' });
    res.json(getOutreachCampaign(id));
  });

  app.use('/api/v1', router);
}
