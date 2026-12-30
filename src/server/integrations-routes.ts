import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { Express } from 'express';
import { db } from './db.js';
import { ensureCrmSchema } from './crm-routes.js';
import { decryptSecretAtRest, encryptSecretAtRest } from './ai-assist.js';
import { validatePublicUrl } from './policy.js';

const WEBHOOK_SETTINGS_KEY = 'integrations_webhooks_v1';

export interface StoredWebhookConfig {
  enabled: boolean;
  targetUrl: string;
  encryptedSecret: string;
  secretHint: string;
  events: string[];
  updatedAt: string;
}

export function signWebhookPayload(rawBody: string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`;
}

export function buildZapierFriendlyPayload(event: 'lead.created' | 'lead.status_changed', lead: Record<string, unknown>) {
  return {
    event,
    timestamp: new Date().toISOString(),
    source_app: 'lead-radar-studio',
    lead_id: lead.id ?? null,
    title: String(lead.title ?? ''),
    phone: String(lead.phone ?? ''),
    city: String(lead.city ?? ''),
    category: String(lead.category ?? ''),
    source: String(lead.source ?? ''),
    score: Number(lead.score ?? 0),
    stage: String(lead.pipeline_stage ?? lead.status ?? 'new'),
    url: String(lead.url ?? ''),
  };
}

export function buildDeepLinks(rawPhone: string, prefilledText = ''): { phoneNormalized: string; telUrl: string; whatsappUrl: string } {
  let digits = String(rawPhone ?? '').replace(/\D/g, '');
  if (digits.startsWith('0098')) digits = `0${digits.slice(4)}`;
  else if (digits.startsWith('98') && digits.length === 12) digits = `0${digits.slice(2)}`;
  if (!/^0[1-9]\d{9}$/.test(digits)) {
    throw new Error('شماره تماس برای ساخت لینک مستقیم معتبر نیست.');
  }
  const intl = `98${digits.slice(1)}`;
  const textParam = prefilledText.trim() ? `?text=${encodeURIComponent(prefilledText.trim().slice(0, 600))}` : '';
  return {
    phoneNormalized: digits,
    telUrl: `tel:${digits}`,
    whatsappUrl: digits.startsWith('09') ? `https://wa.me/${intl}${textParam}` : '',
  };
}

function icsEscape(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function toIcsUtc(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '20261230T090000Z';
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function buildRemindersIcs(reminders: Array<{ id: number; title: string; due_at: string; lead_title?: string }>): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Lead Radar Studio//CRM Reminders//FA',
    'CALSCALE:GREGORIAN',
  ];
  for (const r of reminders) {
    const start = toIcsUtc(r.due_at);
    const endDate = new Date(Date.parse(r.due_at) + 30 * 60_000);
    const end = toIcsUtc(endDate.toISOString());
    lines.push(
      'BEGIN:VEVENT',
      `UID:lead-radar-rem-${r.id}@local`,
      `DTSTAMP:${toIcsUtc(new Date().toISOString())}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:${icsEscape(r.lead_title ? `${r.title} — ${r.lead_title}` : r.title)}`,
      'DESCRIPTION:یادآوری پیگیری ثبت‌شده در رادار سرنخ',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

function readWebhookConfig(): StoredWebhookConfig {
  const fallback: StoredWebhookConfig = {
    enabled: false,
    targetUrl: '',
    encryptedSecret: '',
    secretHint: '',
    events: ['lead.created', 'lead.status_changed'],
    updatedAt: '',
  };
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(WEBHOOK_SETTINGS_KEY) as { value: string } | undefined;
  if (!row) return fallback;
  try {
    return { ...fallback, ...(JSON.parse(row.value) as Partial<StoredWebhookConfig>) };
  } catch {
    return fallback;
  }
}

export async function dispatchSignedWebhook(
  event: 'lead.created' | 'lead.status_changed',
  lead: Record<string, unknown>,
  options: { fetchImpl?: typeof fetch; overrideConfig?: { enabled: boolean; targetUrl: string; secret: string } } = {},
): Promise<{ sent: boolean; signature?: string; status?: number; reason?: string }> {
  let enabled: boolean;
  let targetUrl: string;
  let secret: string;
  if (options.overrideConfig) {
    enabled = options.overrideConfig.enabled;
    targetUrl = options.overrideConfig.targetUrl;
    secret = options.overrideConfig.secret;
  } else {
    const cfg = readWebhookConfig();
    enabled = cfg.enabled;
    targetUrl = cfg.targetUrl;
    secret = decryptSecretAtRest(cfg.encryptedSecret);
  }
  if (!enabled || !targetUrl || !secret) {
    return { sent: false, reason: 'webhook_disabled' };
  }
  const body = JSON.stringify(buildZapierFriendlyPayload(event, lead));
  const signature = signWebhookPayload(body, secret);
  const fetchFn = options.fetchImpl ?? fetch;
  const res = await fetchFn(targetUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'x-leadradar-event': event,
      'x-leadradar-signature-256': signature,
    },
    body,
    signal: AbortSignal.timeout(5000),
  });
  return { sent: res.ok, status: res.status, signature };
}

export function installIntegrationsRoutes(app: Express): void {
  ensureCrmSchema(db);

  app.get('/api/integrations/webhook', (_req, res) => {
    const cfg = readWebhookConfig();
    res.json({
      enabled: cfg.enabled,
      targetUrl: cfg.targetUrl,
      secretConfigured: Boolean(cfg.encryptedSecret),
      secretHint: cfg.secretHint,
      events: cfg.events,
    });
  });

  app.post('/api/integrations/webhook', (req, res) => {
    try {
      const b = (req.body ?? {}) as { enabled?: boolean; targetUrl?: string; secret?: string; rotateSecret?: boolean; events?: string[] };
      const current = readWebhookConfig();
      const targetUrl = b.targetUrl ? validatePublicUrl(String(b.targetUrl)).toString() : current.targetUrl;
      let encryptedSecret = current.encryptedSecret;
      let secretHint = current.secretHint;
      let generatedSecret: string | undefined;

      if (b.rotateSecret || (!encryptedSecret && b.enabled)) {
        const fresh = randomBytes(24).toString('hex');
        encryptedSecret = encryptSecretAtRest(fresh);
        secretHint = createHash('sha256').update(fresh).digest('hex').slice(0, 8);
        generatedSecret = fresh;
      } else if (typeof b.secret === 'string' && b.secret.trim().length >= 12) {
        const clean = b.secret.trim();
        encryptedSecret = encryptSecretAtRest(clean);
        secretHint = createHash('sha256').update(clean).digest('hex').slice(0, 8);
      }

      const next: StoredWebhookConfig = {
        enabled: Boolean(b.enabled),
        targetUrl,
        encryptedSecret,
        secretHint,
        events: Array.isArray(b.events) ? b.events.map(String).filter((e) => ['lead.created', 'lead.status_changed'].includes(e)) : current.events,
        updatedAt: new Date().toISOString(),
      };
      db.prepare(`
        INSERT INTO app_settings (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `).run(WEBHOOK_SETTINGS_KEY, JSON.stringify(next));
      res.json({
        ok: true,
        enabled: next.enabled,
        targetUrl: next.targetUrl,
        secretHint: next.secretHint,
        ...(generatedSecret ? { newSecretOnce: generatedSecret } : {}),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ذخیره تنظیمات وب‌هوک ناموفق بود.' });
    }
  });

  app.get('/api/integrations/reminders.ics', (_req, res) => {
    const rows = db.prepare(`
      SELECT r.id, r.title, r.due_at, l.title AS lead_title
      FROM lead_reminders r
      LEFT JOIN leads l ON l.id = r.lead_id
      WHERE r.done = 0
      ORDER BY r.due_at ASC
      LIMIT 200
    `).all() as unknown as Array<{ id: number; title: string; due_at: string; lead_title?: string }>;
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="lead-radar-reminders.ics"');
    res.send(buildRemindersIcs(rows));
  });

  app.get('/api/integrations/deep-links', (req, res) => {
    try {
      const phone = String(req.query.phone ?? '');
      const text = String(req.query.text ?? '');
      res.json(buildDeepLinks(phone, text));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'شماره معتبر نیست.' });
    }
  });

  app.get('/api/integrations/docs', (_req, res) => {
    res.json({
      title: 'مستندات اتصالات محلی رادار سرنخ (Local REST & Webhooks)',
      defaultEnabled: false,
      authentication: 'Authorization: Bearer <API_KEY> یا هدر x-api-key (تنها پس از فعال‌سازی دستی در تنظیمات)',
      webhookSignatureHeader: 'X-LeadRadar-Signature-256: sha256=<HMAC_SHA256_HEX>',
      compatibleWith: ['Zapier', 'Make.com', 'n8n', 'Google Calendar / Apple Calendar (.ics)'],
      endpoints: [
        { method: 'GET', path: '/api/v1/leads', description: 'دریافت فهرست سرنخ‌ها (نیازمند توکن و فعال‌سازی)' },
        { method: 'GET', path: '/api/integrations/reminders.ics', description: 'خروجی تقویم یادآوری‌های CRM با فرمت ICS' },
        { method: 'GET', path: '/api/integrations/deep-links?phone=...&text=...', description: 'لینک مستقیم تماس (tel:) و واتساپ (wa.me)' },
      ],
    });
  });
}
