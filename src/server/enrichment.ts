import type { Express } from 'express';
import { db, listLeads } from './db.js';
import { inferIranCityFromText, iranPhoneAreaInfo } from '../shared/iran-geography.js';
import { classifyPhoneKind } from '../shared/lead-scoring.js';

export interface EnrichedField<T = string | number | boolean> {
  value: T;
  source: string;
  observedAt: string;
}

export interface LeadEnrichmentRecord {
  leadId: number;
  fields: Record<string, EnrichedField>;
}

export function normalizeIranAddress(raw: string | undefined): string {
  return String(raw ?? '')
    .replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
    .replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)))
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200e\u200f]/g, '')
    .replace(/(^|[\s،,])خ\.\s*/g, '$1خیابان ')
    .replace(/(^|[\s،,])م\.\s*/g, '$1میدان ')
    .replace(/(^|[\s،,])ب\.\s*/g, '$1بلوار ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

export function detectDistrict(address: string): string {
  const norm = normalizeIranAddress(address);
  const m = norm.match(/(?:محله|منطقه|شهرک)\s+([^\s،,.-]+(?:\s+[^\s،,.-]+)?)/);
  return m?.[1]?.trim() ?? '';
}

export function detectPublicMessengerFlags(socialLinks: string | undefined, website: string | undefined): {
  whatsappVisible: boolean;
  telegramVisible: boolean;
  instagramVisible: boolean;
  eitaaVisible: boolean;
} {
  const hay = `${socialLinks ?? ''} ${website ?? ''}`.toLowerCase();
  return {
    whatsappVisible: /wa\.me\/|api\.whatsapp\.com|whatsapp\.com\/send/.test(hay),
    telegramVisible: /t\.me\/|telegram\.me\//.test(hay),
    instagramVisible: /instagram\.com\//.test(hay),
    eitaaVisible: /eitaa\.com\//.test(hay),
  };
}

export function ensureEnrichmentSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS lead_enrichment (
      lead_id INTEGER NOT NULL,
      field_name TEXT NOT NULL,
      field_value TEXT NOT NULL,
      source TEXT NOT NULL,
      observed_at TEXT NOT NULL,
      PRIMARY KEY (lead_id, field_name)
    );
  `);
}

function saveEnrichedField(leadId: number, fieldName: string, value: string | number | boolean, source: string, observedAt: string): void {
  if (value === '' || value === null || value === undefined) return;
  db.prepare(`
    INSERT INTO lead_enrichment (lead_id, field_name, field_value, source, observed_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(lead_id, field_name) DO UPDATE SET
      field_value = excluded.field_value,
      source = excluded.source,
      observed_at = excluded.observed_at
  `).run(leadId, fieldName, JSON.stringify(value), source.slice(0, 80), observedAt);
}

export function getLeadEnrichment(leadId: number): LeadEnrichmentRecord {
  ensureEnrichmentSchema();
  const rows = db.prepare('SELECT field_name, field_value, source, observed_at FROM lead_enrichment WHERE lead_id = ?').all(leadId) as unknown as Array<{
    field_name: string;
    field_value: string;
    source: string;
    observed_at: string;
  }>;
  const fields: Record<string, EnrichedField> = {};
  for (const r of rows) {
    try {
      fields[r.field_name] = {
        value: JSON.parse(r.field_value),
        source: r.source,
        observedAt: r.observed_at,
      };
    } catch { /* ignore malformed value */ }
  }
  return { leadId, fields };
}

export function installEnrichmentRoutes(app: Express): void {
  ensureEnrichmentSchema();

  app.get('/api/leads/:id/enrichment', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'شناسه سرنخ معتبر نیست.' });
    res.json(getLeadEnrichment(id));
  });

  app.post('/api/leads/:id/enrichment', (req, res) => {
    const id = Number(req.params.id);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const source = String(body.source ?? 'public-business-page').trim().slice(0, 80);
    const observedAt = typeof body.observedAt === 'string' && Number.isFinite(Date.parse(body.observedAt))
      ? new Date(body.observedAt).toISOString()
      : new Date().toISOString();

    const exists = db.prepare('SELECT id FROM leads WHERE id = ?').get(id);
    if (!exists) return res.status(404).json({ error: 'سرنخ یافت نشد.' });

    const allowedKeys = ['website', 'openingHours', 'rating', 'reviewCount', 'photosCount', 'socialLinks', 'address', 'district', 'city', 'phoneType'] as const;
    for (const key of allowedKeys) {
      if (body[key] === undefined || body[key] === null || body[key] === '') continue;
      if (key === 'address') {
        const normAddr = normalizeIranAddress(String(body.address));
        saveEnrichedField(id, 'address', normAddr, source, observedAt);
        const district = detectDistrict(normAddr);
        if (district) saveEnrichedField(id, 'district', district, 'address-normalization', observedAt);
        const inferredCity = inferIranCityFromText(normAddr);
        if (inferredCity) saveEnrichedField(id, 'city', inferredCity, 'address-normalization', observedAt);
      } else {
        saveEnrichedField(id, key, body[key] as string | number | boolean, source, observedAt);
      }
    }

    const flags = detectPublicMessengerFlags(
      typeof body.socialLinks === 'string' ? body.socialLinks : undefined,
      typeof body.website === 'string' ? body.website : undefined,
    );
    if (flags.whatsappVisible) saveEnrichedField(id, 'whatsappVisible', true, source, observedAt);
    if (flags.telegramVisible) saveEnrichedField(id, 'telegramVisible', true, source, observedAt);
    if (flags.instagramVisible) saveEnrichedField(id, 'instagramVisible', true, source, observedAt);
    if (flags.eitaaVisible) saveEnrichedField(id, 'eitaaVisible', true, source, observedAt);

    res.status(201).json(getLeadEnrichment(id));
  });

  app.post('/api/leads/enrichment/normalize-all', (_req, res) => {
    const leads = listLeads({ excludeDemo: true, limit: 10000 });
    const now = new Date().toISOString();
    let processed = 0;
    for (const lead of leads) {
      const kind = classifyPhoneKind(lead.phone);
      if (kind !== 'none') {
        saveEnrichedField(lead.id, 'phoneType', kind, 'phone-prefix-rule', now);
      }
      if (lead.phone && kind === 'landline') {
        const info = iranPhoneAreaInfo(lead.phone);
        if (info.city) saveEnrichedField(lead.id, 'cityFromAreaCode', info.city, 'iran-area-code', now);
      }
      if (lead.address) {
        const norm = normalizeIranAddress(lead.address);
        if (norm) saveEnrichedField(lead.id, 'address', norm, 'address-normalization', now);
        const dist = detectDistrict(norm);
        if (dist) saveEnrichedField(lead.id, 'district', dist, 'address-normalization', now);
      }
      const flags = detectPublicMessengerFlags(lead.socialLinks, lead.website);
      if (flags.whatsappVisible) saveEnrichedField(lead.id, 'whatsappVisible', true, lead.source, now);
      if (flags.telegramVisible) saveEnrichedField(lead.id, 'telegramVisible', true, lead.source, now);
      if (flags.instagramVisible) saveEnrichedField(lead.id, 'instagramVisible', true, lead.source, now);
      if (flags.eitaaVisible) saveEnrichedField(lead.id, 'eitaaVisible', true, lead.source, now);
      processed++;
    }
    res.json({ ok: true, processed });
  });
}
