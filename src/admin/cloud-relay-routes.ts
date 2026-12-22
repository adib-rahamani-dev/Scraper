import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { APP_VERSION } from '../shared/app-version.js';
import { normalizeSearchText, parseClampedInt } from '../shared/security.js';

export type CloudCommand = {
  id: string;
  type:
    | 'create_lead'
    | 'update_lead'
    | 'scrape_topic'
    | 'scrape_url'
    | 'browser_command'
    | 'outreach_send_one'
    | 'outreach_campaign';
  payload: Record<string, unknown>;
  status: 'queued' | 'running' | 'completed' | 'failed';
  result?: unknown;
  error?: string;
  createdAt: string;
  updatedAt: string;
};

export type CloudAgentConfig = {
  apiKeyHash: string;
  hint: string;
  lastSyncAt: string | null;
  bridgeConnected: boolean;
  syncedLeadsCount: number;
  messengers?: unknown[];
  dashboard?: unknown;
};

const CONFIG_BLOB = 'lead-radar-admin/agent-config.json';
const LEADS_BLOB = 'lead-radar-admin/leads-snapshot.json';
const COMMANDS_BLOB = 'lead-radar-admin/commands.json';

function hashKey(raw: string): string {
  return createHash('sha256').update(raw.trim()).digest('hex');
}

export async function readBlobJson<T>(pathname: string, fallback: T): Promise<T> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) return fallback;
  const listRes = await fetch(`https://blob.vercel-storage.com?prefix=${encodeURIComponent(pathname)}`, {
    headers: { authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  if (!listRes.ok) return fallback;
  const data = (await listRes.json()) as { blobs?: Array<{ pathname: string; url: string }> };
  const found = data.blobs?.find((b) => b.pathname === pathname);
  if (!found) return fallback;
  const fileRes = await fetch(found.url, { cache: 'no-store' });
  if (!fileRes.ok) return fallback;
  return ((await fileRes.json().catch(() => fallback)) as T) ?? fallback;
}

export async function writeBlobJson(pathname: string, value: unknown): Promise<void> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error('BLOB_READ_WRITE_TOKEN تنظیم نشده است.');
  const res = await fetch(`https://blob.vercel-storage.com/${pathname}`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json; charset=utf-8',
      'x-api-version': '7',
      'x-add-random-suffix': '0',
      'x-allow-overwrite': '1',
    },
    body: JSON.stringify(value),
  });
  if (!res.ok) {
    throw new Error(`خطا در ذخیره Blob (${res.status})`);
  }
}

async function authorizeCloudApi(req: express.Request): Promise<CloudAgentConfig | null> {
  const cfg = await readBlobJson<CloudAgentConfig | null>(CONFIG_BLOB, null);
  if (!cfg?.apiKeyHash || !/^[0-9a-f]{64}$/i.test(cfg.apiKeyHash)) return null;
  const auth = String(req.headers.authorization ?? '');
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const xKey = String(req.headers['x-api-key'] ?? '').trim();
  const submitted = bearer || xKey;
  if (!submitted) return null;
  const subHash = hashKey(submitted);
  if (subHash.length !== cfg.apiKeyHash.length) return null;
  return timingSafeEqual(Buffer.from(subHash, 'hex'), Buffer.from(cfg.apiKeyHash, 'hex')) ? cfg : null;
}

async function enqueueCloudCommand(
  type: CloudCommand['type'],
  payload: Record<string, unknown>,
  waitSync = false,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const commands = await readBlobJson<CloudCommand[]>(COMMANDS_BLOB, []);
  const cmd: CloudCommand = {
    id: randomUUID(),
    type,
    payload,
    status: 'queued',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const trimmed = [cmd, ...commands].slice(0, 200);
  await writeBlobJson(COMMANDS_BLOB, trimmed);

  if (waitSync) {
    const deadline = Date.now() + 22_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1500));
      const latest = await readBlobJson<CloudCommand[]>(COMMANDS_BLOB, []);
      const match = latest.find((c) => c.id === cmd.id);
      if (match && (match.status === 'completed' || match.status === 'failed')) {
        return {
          status: match.status === 'completed' ? 200 : 502,
          body: { commandId: match.id, status: match.status, result: match.result, error: match.error },
        };
      }
    }
  }

  return {
    status: 202,
    body: {
      commandId: cmd.id,
      status: 'queued',
      pollUrl: `/api/v1/commands/${cmd.id}`,
      message: 'دستور در صف ابری ثبت شد و توسط سیستم متصل اجرا می‌شود.',
    },
  };
}

export function buildCloudOpenApiSpec(baseUrl: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Lead Radar Studio — Cloud AI API (Muse / Meta / External Agents)',
      version: APP_VERSION,
      description:
        'Public HTTPS REST API for cloud AI agents (Muse, Meta, ChatGPT Actions, n8n) to query leads, launch scrapers, and automate WhatsApp/Telegram/Eitaa/Bale/Rubika messaging via your connected Lead Radar PC.',
    },
    servers: [{ url: `${baseUrl}/api/v1` }],
    security: [{ BearerAuth: [] }],
    components: {
      securitySchemes: {
        BearerAuth: { type: 'http', scheme: 'bearer' },
        ApiKeyAuth: { type: 'apiKey', in: 'header', name: 'x-api-key' },
      },
    },
    paths: {
      '/capabilities': { get: { operationId: 'getCapabilities', summary: 'Check PC online status, messengers & dashboard stats' } },
      '/leads': {
        get: { operationId: 'listLeads', summary: 'Search & filter synced leads (search, city, status, phoneOnly, limit)' },
        post: { operationId: 'createLead', summary: 'Create/upsert a lead on connected PC' },
      },
      '/leads/{id}': { patch: { operationId: 'updateLead', summary: 'Update lead status or note' } },
      '/scrape/topic': { post: { operationId: 'scrapeTopic', summary: 'Launch public topic scraping campaign on PC' } },
      '/scrape/url': { post: { operationId: 'scrapeUrl', summary: 'Scrape a custom URL on PC' } },
      '/browser/command': { post: { operationId: 'browserCommand', summary: 'Send command to Chrome Extension Bridge on PC' } },
      '/outreach/send-one': {
        post: {
          operationId: 'sendMessengerMessage',
          summary: 'Send a message on WhatsApp/Telegram/Eitaa/Bale/Rubika (pass ?wait=true for synchronous result)',
        },
      },
      '/outreach/campaigns': {
        post: { operationId: 'createOutreachCampaign', summary: 'Create and auto-start bulk messenger outreach campaign on PC' },
      },
      '/commands/{id}': { get: { operationId: 'getCommandResult', summary: 'Poll result of a queued cloud command' } },
    },
  };
}

export function mountVercelCloudRelay(
  app: express.Express,
  requireAdmin: express.RequestHandler,
): void {
  app.get('/api/openapi.json', (req, res) => {
    const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
    const host = req.get('host') || 'lead-radar-jade.vercel.app';
    res.json(buildCloudOpenApiSpec(`${proto}://${host}`));
  });

  // Admin endpoints for Cloud API key & status
  app.get('/api/admin/cloud-api/status', requireAdmin, async (_req, res) => {
    const cfg = await readBlobJson<CloudAgentConfig | null>(CONFIG_BLOB, null);
    const cmds = await readBlobJson<CloudCommand[]>(COMMANDS_BLOB, []);
    const online = Boolean(cfg?.lastSyncAt && Date.now() - Date.parse(cfg.lastSyncAt) < 30_000);
    res.json({
      configured: Boolean(cfg?.apiKeyHash),
      hint: cfg?.hint || '',
      online,
      lastSyncAt: cfg?.lastSyncAt || null,
      syncedLeadsCount: cfg?.syncedLeadsCount || 0,
      queuedCommands: cmds.filter((c) => c.status === 'queued' || c.status === 'running').length,
    });
  });

  app.post('/api/admin/cloud-api/rotate-key', requireAdmin, async (_req, res) => {
    const rawKey = `lr_cloud_${randomBytes(24).toString('hex')}`;
    const existing = await readBlobJson<CloudAgentConfig | null>(CONFIG_BLOB, null);
    const next: CloudAgentConfig = {
      apiKeyHash: hashKey(rawKey),
      hint: `sha256:${hashKey(rawKey).slice(0, 8)}…`,
      lastSyncAt: existing?.lastSyncAt || null,
      bridgeConnected: existing?.bridgeConnected || false,
      syncedLeadsCount: existing?.syncedLeadsCount || 0,
      messengers: existing?.messengers,
      dashboard: existing?.dashboard,
    };
    await writeBlobJson(CONFIG_BLOB, next);
    res.json({ apiKey: rawKey, hint: next.hint });
  });

  // PC Bridge Sync endpoints (authenticated with same Cloud API Key)
  app.post('/api/bridge-sync/heartbeat', async (req, res) => {
    const cfg = await authorizeCloudApi(req);
    if (!cfg) return res.status(401).json({ error: 'کلید اتصال ابری نامعتبر است.' });
    const body = req.body ?? {};
    const leads = Array.isArray(body.leads) ? body.leads.slice(0, 5000) : null;
    if (leads) {
      await writeBlobJson(LEADS_BLOB, leads);
    }
    const nextCfg: CloudAgentConfig = {
      apiKeyHash: cfg.apiKeyHash,
      hint: cfg.hint,
      lastSyncAt: new Date().toISOString(),
      bridgeConnected: Boolean(body.bridgeConnected),
      syncedLeadsCount: leads ? leads.length : (typeof body.leadsCount === 'number' ? body.leadsCount : cfg.syncedLeadsCount || 0),
      messengers: Array.isArray(body.messengers) ? body.messengers : cfg.messengers,
      dashboard: body.dashboard ?? cfg.dashboard,
    };
    await writeBlobJson(CONFIG_BLOB, nextCfg);

    const commands = await readBlobJson<CloudCommand[]>(COMMANDS_BLOB, []);
    const pending = commands.filter((c) => c.status === 'queued').slice(0, 5);
    if (pending.length) {
      const pendingIds = new Set(pending.map((p) => p.id));
      const updated = commands.map((c) =>
        pendingIds.has(c.id) ? { ...c, status: 'running' as const, updatedAt: new Date().toISOString() } : c,
      );
      await writeBlobJson(COMMANDS_BLOB, updated);
    }
    res.json({ ok: true, commands: pending });
  });

  app.post('/api/bridge-sync/complete', async (req, res) => {
    if (!(await authorizeCloudApi(req))) return res.status(401).json({ error: 'کلید اتصال ابری نامعتبر است.' });
    const { commandId, status, result, error } = req.body ?? {};
    const commands = await readBlobJson<CloudCommand[]>(COMMANDS_BLOB, []);
    const updated = commands.map((c) =>
      c.id === commandId
        ? {
            ...c,
            status: (status === 'completed' ? 'completed' : 'failed') as CloudCommand['status'],
            result,
            error: error ? String(error) : undefined,
            updatedAt: new Date().toISOString(),
          }
        : c,
    );
    await writeBlobJson(COMMANDS_BLOB, updated);
    res.json({ ok: true });
  });

  // Public Cloud AI API (/api/v1/*)
  const v1 = express.Router();
  v1.use(async (req, res, next) => {
    const cfg = await authorizeCloudApi(req);
    if (!cfg) {
      return res.status(401).json({ error: 'Authorization: Bearer <CLOUD_API_KEY> required.' });
    }
    (res.locals as { cloudCfg?: CloudAgentConfig }).cloudCfg = cfg;
    next();
  });

  v1.get('/capabilities', async (_req, res) => {
    const cfg = (res.locals as { cloudCfg?: CloudAgentConfig }).cloudCfg ?? await readBlobJson<CloudAgentConfig | null>(CONFIG_BLOB, null);
    const online = Boolean(cfg?.lastSyncAt && Date.now() - Date.parse(cfg.lastSyncAt) < 30_000);
    res.json({
      service: 'lead-radar-cloud-relay',
      version: APP_VERSION,
      pcOnline: online,
      lastSyncAt: cfg?.lastSyncAt || null,
      bridgeConnected: cfg?.bridgeConnected || false,
      syncedLeadsCount: cfg?.syncedLeadsCount || 0,
      messengers: cfg?.messengers || [],
      dashboard: cfg?.dashboard || null,
    });
  });

  v1.get('/leads', async (req, res) => {
    let rows = await readBlobJson<Array<Record<string, unknown>>>(LEADS_BLOB, []);
    const search = normalizeSearchText(req.query.search ?? '');
    const city = String(req.query.city ?? '').trim();
    const source = String(req.query.source ?? '').trim();
    const status = String(req.query.status ?? '').trim();
    const phoneOnly = req.query.phoneOnly === '1' || req.query.phoneOnly === 'true';
    const limit = parseClampedInt(req.query.limit, 100, 1, 1000);
    const offset = parseClampedInt(req.query.offset, 0, 0, 1_000_000);

    if (search) {
      rows = rows.filter((l) =>
        normalizeSearchText(`${l.title || ''} ${l.phone || ''} ${l.city || ''} ${l.category || ''} ${l.note || ''}`).includes(search),
      );
    }
    if (city) rows = rows.filter((l) => l.city === city);
    if (source) rows = rows.filter((l) => l.source === source);
    if (status) rows = rows.filter((l) => l.status === status);
    if (phoneOnly) rows = rows.filter((l) => Boolean(String(l.phone || '').trim()));

    res.json({ total: rows.length, limit, offset, items: rows.slice(offset, offset + limit) });
  });

  const commandMap: Array<[string, 'post' | 'patch', CloudCommand['type']]> = [
    ['/leads', 'post', 'create_lead'],
    ['/scrape/topic', 'post', 'scrape_topic'],
    ['/scrape/url', 'post', 'scrape_url'],
    ['/browser/command', 'post', 'browser_command'],
    ['/outreach/send-one', 'post', 'outreach_send_one'],
    ['/outreach/campaigns', 'post', 'outreach_campaign'],
  ];

  for (const [path, method, cmdType] of commandMap) {
    v1[method](path, async (req, res) => {
      const { wait: bodyWait, ...cleanPayload } = ((req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>);
      const waitSync = req.query.wait === 'true' || req.query.wait === '1' || bodyWait === true;
      const out = await enqueueCloudCommand(cmdType, cleanPayload, waitSync);
      res.status(out.status).json(out.body);
    });
  }

  v1.patch('/leads/:id', async (req, res) => {
    const waitSync = req.query.wait === 'true' || req.query.wait === '1';
    const cleanBody = req.body && typeof req.body === 'object' ? { ...(req.body as Record<string, unknown>) } : {};
    delete cleanBody.id;
    const out = await enqueueCloudCommand(
      'update_lead',
      { ...cleanBody, id: parseClampedInt(req.params.id, 0, 1, 1_000_000_000) },
      waitSync,
    );
    res.status(out.status).json(out.body);
  });

  v1.get('/commands', async (_req, res) => {
    const cmds = await readBlobJson<CloudCommand[]>(COMMANDS_BLOB, []);
    res.json({ items: cmds.slice(0, 50) });
  });

  v1.get('/commands/:id', async (req, res) => {
    const cmds = await readBlobJson<CloudCommand[]>(COMMANDS_BLOB, []);
    const found = cmds.find((c) => c.id === req.params.id);
    if (!found) return res.status(404).json({ error: 'دستور یافت نشد.' });
    res.json(found);
  });

  app.use('/api/v1', v1);
}
