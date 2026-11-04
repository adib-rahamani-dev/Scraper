import type { DatabaseSync } from 'node:sqlite';
import type { BusinessContact, BusinessContactInput, BusinessContactProvenance, Lead, MapSourceId } from '../shared/types.js';
import type { ExportAd } from './excel-export.js';
import { normalizeIranianPhone } from './extractor.js';
import { canonicalBusinessUrl, validatePublicUrl } from './policy.js';
import { bankSearchText } from '../shared/lead-bank.js';

const mapSources = new Set<MapSourceId>(['google-maps', 'neshan', 'balad']);
const sourceLabels: Record<MapSourceId, string> = { 'google-maps': 'Google Maps', neshan: 'نشان', balad: 'بلد' };
const businessColumns: Record<string, string> = {
  business_description: "TEXT NOT NULL DEFAULT ''",
  business_address: "TEXT NOT NULL DEFAULT ''",
  business_website: "TEXT NOT NULL DEFAULT ''",
  business_contact_source: "TEXT NOT NULL DEFAULT ''",
  business_contact_basis: "TEXT NOT NULL DEFAULT ''",
  business_verified_at: "TEXT NOT NULL DEFAULT ''",
  business_provenance: "TEXT NOT NULL DEFAULT '[]'",
};

/** Adds only optional columns: existing leads, snapshots and IDs stay intact. */
export function ensureBusinessContactSchema(db: DatabaseSync): void {
  const columns = new Set((db.prepare('PRAGMA table_info(leads)').all() as unknown as Array<{ name: string }>).map(column => column.name));
  if (!columns.has('id')) throw new Error('بانک سرنخ‌ها هنوز ساخته نشده است.');
  for (const [column, definition] of Object.entries(businessColumns)) {
    if (!columns.has(column)) db.exec(`ALTER TABLE leads ADD COLUMN ${column} ${definition}`);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_leads_business_phone ON leads(phone); CREATE INDEX IF NOT EXISTS idx_leads_business_url ON leads(url);');
}

function text(value: unknown, limit: number, label: string): string {
  if (value !== undefined && value !== null && typeof value !== 'string') throw new Error(`${label} باید متن باشد.`);
  const normalized = String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\s+/g, ' ').trim();
  if (normalized.length > limit) throw new Error(`${label} بیش از حد طولانی است.`);
  return normalized;
}

/** Validates a single user-selected public BUSINESS contact, with no page fetch. */
export function normalizeBusinessContact(raw: unknown): BusinessContactInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('اطلاعات مکان معتبر نیست.');
  const input = raw as Record<string, unknown>;
  if (!mapSources.has(input.source as MapSourceId)) throw new Error('منبع نقشه معتبر نیست.');
  if (input.confirmed !== true || input.contactSource !== 'visible-public-business') throw new Error('ثبت فقط برای تماس عمومی کسب‌وکار انتخاب‌شده و با تأیید تو انجام می‌شود.');
  const source = input.source as MapSourceId;
  const title = text(input.title, 240, 'نام کسب‌وکار');
  if (title.length < 2) throw new Error('نام کسب‌وکار لازم است.');
  const url = canonicalBusinessUrl(source, text(input.url, 4096, 'لینک مکان'));
  const phone = normalizeIranianPhone(text(input.phone, 80, 'شمارهٔ تماس'));
  if (!phone) throw new Error('شمارهٔ کامل و نمایان ایرانی لازم است؛ شمارهٔ مخفی، ناقص یا عدد داخل توضیحات ثبت نمی‌شود.');
  const websiteText = text(input.website, 2048, 'وب‌سایت');
  const website = websiteText ? validatePublicUrl(websiteText).toString() : '';
  return {
    source, title, url, phone, website,
    category: text(input.category, 160, 'دسته‌بندی'),
    address: text(input.address, 600, 'نشانی'),
    city: text(input.city, 100, 'شهر'),
    description: text(input.description, 4000, 'توضیحات'),
    contactSource: 'visible-public-business', confirmed: true,
  };
}

type ContactRow = {
  id: number; project_id: number; source: string; title: string; phone: string; city: string; category: string;
  url: string; score: number; status: Lead['status']; is_business: number; discovered_at: string;
  business_description: string; business_address: string; business_website: string;
  business_contact_source: string; business_contact_basis: string; business_verified_at: string; business_provenance: string;
};

function provenance(value: string): BusinessContactProvenance[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is BusinessContactProvenance => Boolean(item && typeof item === 'object'
      && mapSources.has(item.source) && typeof item.url === 'string' && typeof item.title === 'string'
      && typeof item.observedAt === 'string' && item.contactSource === 'visible-public-business'));
  } catch { return []; }
}

function mapContact(row: ContactRow): BusinessContact {
  return {
    id: row.id, projectId: row.project_id, source: row.source, title: row.title, phone: row.phone,
    phoneMasked: `${row.phone.slice(0, 4)}•••${row.phone.slice(-4)}`, city: row.city, category: row.category,
    url: row.url, score: row.score, status: row.status, isBusiness: Boolean(row.is_business), discoveredAt: row.discovered_at,
    description: row.business_description, address: row.business_address, website: row.business_website,
    contactSource: 'visible-public-business', contactBasis: 'public-business', verifiedAt: row.business_verified_at,
    provenance: provenance(row.business_provenance),
  };
}

/** Same phone across map providers is one lead, with all source evidence retained. */
export function saveBusinessContact(db: DatabaseSync, raw: unknown): { contact: BusinessContact; duplicate: boolean } {
  const input = normalizeBusinessContact(raw);
  ensureBusinessContactSchema(db);
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const existingRows = db.prepare("SELECT * FROM leads WHERE phone = ? OR (url = ? AND business_contact_source != '') ORDER BY id LIMIT 3").all(input.phone, input.url) as unknown as ContactRow[];
    const existing = existingRows[0];
    if (existingRows.some(row => row.phone !== input.phone)) throw new Error('این لینک قبلاً با شمارهٔ دیگری ثبت شده است؛ برای جلوگیری از جایگزینی اشتباه، ابتدا آن را بررسی کن.');
    const evidence = provenance(existing?.business_provenance ?? '[]');
    const observation: BusinessContactProvenance = { source: input.source, url: input.url, title: input.title, observedAt: now, contactSource: input.contactSource };
    const evidenceIndex = evidence.findIndex(item => item.source === input.source && item.url === input.url);
    if (evidenceIndex >= 0) evidence[evidenceIndex] = observation; else evidence.push(observation);
    let id: number;
    if (existing) {
      id = existing.id;
      // Preserve CRM status, original source/title and all non-empty earlier details.
      db.prepare(`UPDATE leads SET
        city = CASE WHEN city = '' THEN ? ELSE city END,
        category = CASE WHEN category = '' THEN ? ELSE category END,
        business_description = CASE WHEN business_description = '' THEN ? ELSE business_description END,
        business_address = CASE WHEN business_address = '' THEN ? ELSE business_address END,
        business_website = CASE WHEN business_website = '' THEN ? ELSE business_website END,
        business_contact_source = 'visible-public-business', business_contact_basis = 'public-business',
        business_verified_at = ?, business_provenance = ?, is_business = 1
        WHERE id = ?`).run(input.city, input.category, input.description, input.address, input.website, now, JSON.stringify(evidence), id);
    } else {
      let project = db.prepare("SELECT id FROM projects WHERE source = ? AND name = ? AND campaign_id IS NULL ORDER BY id LIMIT 1").get(input.source, `کسب‌وکارهای انتخابی • ${sourceLabels[input.source]}`) as { id: number } | undefined;
      if (!project) {
        const projectResult = db.prepare(`INSERT INTO projects
          (campaign_id, name, target_url, source, city, keywords, max_pages, delay_ms, status, created_at, updated_at)
          VALUES (NULL, ?, ?, ?, '', '[]', 1, 30000, 'paused', ?, ?)`)
          .run(`کسب‌وکارهای انتخابی • ${sourceLabels[input.source]}`, input.url, input.source, now, now);
        project = { id: Number(projectResult.lastInsertRowid) };
      }
      const result = db.prepare(`INSERT INTO leads
        (project_id, run_id, source, title, phone, city, category, url, score, status, is_business, discovered_at,
         business_description, business_address, business_website, business_contact_source, business_contact_basis, business_verified_at, business_provenance)
        VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 85, 'new', 1, ?, ?, ?, ?, 'visible-public-business', 'public-business', ?, ?)`)
        .run(project.id, input.source, input.title, input.phone, input.city, input.category, input.url, now, input.description, input.address, input.website, now, JSON.stringify(evidence));
      id = Number(result.lastInsertRowid);
    }
    const saved = db.prepare('SELECT * FROM leads WHERE id = ?').get(id) as unknown as ContactRow;
    db.exec('COMMIT');
    return { contact: mapContact(saved), duplicate: Boolean(existing) };
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

export type BusinessContactFilters = { source?: string; city?: string; category?: string; search?: string; limit?: number };

export function listBusinessContacts(db: DatabaseSync, filters: BusinessContactFilters = {}): BusinessContact[] {
  ensureBusinessContactSchema(db);
  const where = ["business_contact_source = 'visible-public-business'"];
  const params: Array<string | number> = [];
  if (filters.source && mapSources.has(filters.source as MapSourceId)) {
    where.push("EXISTS (SELECT 1 FROM json_each(leads.business_provenance) WHERE json_extract(value, '$.source') = ?)"); params.push(filters.source);
  }
  if (filters.city) { where.push('city = ?'); params.push(filters.city); }
  if (filters.category) { where.push('category LIKE ?'); params.push(`%${filters.category}%`); }
  const limit=Math.max(1,Math.min(100_000,Number.isFinite(filters.limit)?Math.floor(filters.limit!):100_000));
  const terms=bankSearchText(filters.search||'').split(' ').filter(Boolean);
  return (db.prepare(`SELECT * FROM leads WHERE ${where.join(' AND ')} ORDER BY discovered_at DESC, id DESC LIMIT 100000`).all(...params) as unknown as ContactRow[]).map(mapContact)
    .filter(contact=>{const text=bankSearchText(`${contact.title} ${contact.phone} ${contact.city} ${contact.category} ${contact.address}`);return terms.every(term=>text.includes(term));}).slice(0,limit);
}

export function enrichBusinessLeads(db: DatabaseSync, leads: Lead[]): Lead[] {
  ensureBusinessContactSchema(db);
  const contacts = new Map(listBusinessContacts(db).map(contact => [contact.id, contact]));
  return leads.map(lead => contacts.has(lead.id) ? { ...lead, ...contacts.get(lead.id)! } : lead);
}

export function businessContactExportAds(db: DatabaseSync, filters: BusinessContactFilters = {}): ExportAd[] {
  return listBusinessContacts(db, filters).map(contact => ({
    source: contact.source, title: contact.title, url: contact.url, phone: contact.phone,
    city: contact.city, category: contact.category, topic: '', region: '', price: '', description: contact.description,
    status: contact.status, note: '', saved_at: contact.discoveredAt,
    address: contact.address, website: contact.website, contact_source: contact.contactSource,
    verified_at: contact.verifiedAt, provenance: JSON.stringify(contact.provenance),
    attributes: JSON.stringify([
      { label: 'نشانی', value: contact.address }, { label: 'وب‌سایت', value: contact.website },
      { label: 'روش ثبت', value: contact.contactSource }, { label: 'زمان تأیید', value: contact.verifiedAt },
      { label: 'شواهد منبع', value: contact.provenance.map(item => `${sourceLabels[item.source]}: ${item.url}`).join('\n') },
    ].filter(item => item.value)),
  }));
}
