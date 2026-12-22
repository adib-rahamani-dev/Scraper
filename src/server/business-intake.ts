import type { DatabaseSync } from 'node:sqlite';
import type { BusinessContact, BusinessContactInput, BusinessContactProvenance, Lead, MapSourceId } from '../shared/types.js';
import type { ExportAd } from './excel-export.js';
import { normalizeIranianPhone } from './extractor.js';
import { canonicalBusinessUrl, validatePublicUrl } from './policy.js';
import { bankSearchText } from '../shared/lead-bank.js';
import { inferIranCityFromText, iranPhoneAreaInfo } from '../shared/iran-geography.js';

type BusinessSourceId = MapSourceId | 'avval';
const mapSources = new Set<BusinessSourceId>(['google-maps', 'neshan', 'balad', 'avval']);
const sourceLabels: Record<BusinessSourceId, string> = { 'google-maps': 'Google Maps', neshan: 'نشان', balad: 'بلد', avval: 'کتاب اول' };
const businessColumns: Record<string, string> = {
  business_description: "TEXT NOT NULL DEFAULT ''",
  business_address: "TEXT NOT NULL DEFAULT ''",
  business_website: "TEXT NOT NULL DEFAULT ''",
  business_rating: "TEXT NOT NULL DEFAULT ''",
  business_review_count: 'INTEGER NOT NULL DEFAULT 0',
  business_hours: "TEXT NOT NULL DEFAULT ''",
  business_coordinates: "TEXT NOT NULL DEFAULT ''",
  business_email: "TEXT NOT NULL DEFAULT ''",
  business_socials: "TEXT NOT NULL DEFAULT ''",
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
  if (!mapSources.has(input.source as BusinessSourceId)) throw new Error('منبع نقشه معتبر نیست.');
  if (input.confirmed !== true || input.contactSource !== 'visible-public-business') throw new Error('ثبت فقط برای تماس عمومی کسب‌وکار انتخاب‌شده و با تأیید تو انجام می‌شود.');
  const source = input.source as BusinessSourceId;
  const title = text(input.title, 240, 'نام کسب‌وکار');
  if (title.length < 2) throw new Error('نام کسب‌وکار لازم است.');
  const url = canonicalBusinessUrl(source, text(input.url, 4096, 'لینک مکان'));
  const phone = normalizeIranianPhone(text(input.phone, 80, 'شمارهٔ تماس'));
  if (!phone) throw new Error('شمارهٔ کامل و نمایان ایرانی لازم است؛ شمارهٔ مخفی، ناقص یا عدد داخل توضیحات ثبت نمی‌شود.');
  const websiteText = text(input.website, 2048, 'وب‌سایت');
  const website = websiteText ? validatePublicUrl(websiteText).toString() : '';
  const address = text(input.address, 600, 'نشانی');
  const explicitCity = text(input.city, 100, 'شهر');
  const inferredCity = explicitCity || inferIranCityFromText(`${address} ${title}`) || iranPhoneAreaInfo(phone).city;
  const reviewCountNum = Number(input.reviewCount ?? 0);
  const reviewCount = Number.isFinite(reviewCountNum) && reviewCountNum > 0 ? Math.min(1_000_000, Math.round(reviewCountNum)) : 0;
  return {
    source, title, url, phone, website,
    category: text(input.category, 160, 'دسته‌بندی'),
    address,
    city: inferredCity,
    description: text(input.description, 4000, 'توضیحات'),
    rating: text(input.rating, 24, 'امتیاز'),
    reviewCount,
    openingHours: text(input.openingHours, 500, 'ساعات کاری'),
    coordinates: text(input.coordinates, 80, 'مختصات'),
    email: text(input.email, 160, 'ایمیل'),
    socialLinks: text(input.socialLinks, 500, 'شبکه‌های اجتماعی'),
    contactSource: 'visible-public-business', confirmed: true,
  };
}

type ContactRow = {
  id: number; project_id: number; source: string; title: string; phone: string; city: string; category: string;
  url: string; score: number; status: Lead['status']; is_business: number; discovered_at: string; note?: string;
  business_description: string; business_address: string; business_website: string;
  business_rating?: string; business_review_count?: number; business_hours?: string;
  business_coordinates?: string; business_email?: string; business_socials?: string;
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
    note: row.note ?? '',
    description: row.business_description, address: row.business_address, website: row.business_website,
    rating: row.business_rating ?? '', reviewCount: row.business_review_count ?? 0,
    openingHours: row.business_hours ?? '', coordinates: row.business_coordinates ?? '',
    email: row.business_email ?? '', socialLinks: row.business_socials ?? '',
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
        business_rating = CASE WHEN business_rating = '' THEN ? ELSE business_rating END,
        business_review_count = CASE WHEN business_review_count = 0 THEN ? ELSE business_review_count END,
        business_hours = CASE WHEN business_hours = '' THEN ? ELSE business_hours END,
        business_coordinates = CASE WHEN business_coordinates = '' THEN ? ELSE business_coordinates END,
        business_email = CASE WHEN business_email = '' THEN ? ELSE business_email END,
        business_socials = CASE WHEN business_socials = '' THEN ? ELSE business_socials END,
        business_contact_source = 'visible-public-business', business_contact_basis = 'public-business',
        business_verified_at = ?, business_provenance = ?, is_business = 1
        WHERE id = ?`).run(
          input.city, input.category, input.description, input.address, input.website,
          input.rating ?? '', input.reviewCount ?? 0, input.openingHours ?? '', input.coordinates ?? '',
          input.email ?? '', input.socialLinks ?? '',
          now, JSON.stringify(evidence), id,
        );
    } else {
      let project = db.prepare("SELECT id FROM projects WHERE source = ? AND name = ? AND campaign_id IS NULL ORDER BY id LIMIT 1").get(input.source, `کسب‌وکارهای انتخابی • ${sourceLabels[input.source]}`) as { id: number } | undefined;
      if (!project) {
        const projectResult = db.prepare(`INSERT INTO projects
          (campaign_id, name, target_url, source, city, keywords, max_pages, delay_ms, status, created_at, updated_at)
          VALUES (NULL, ?, ?, ?, '', '[]', 1, 30000, 'paused', ?, ?)`)
          .run(`کسب‌وکارهای انتخابی • ${sourceLabels[input.source]}`, input.url, input.source, now, now);
        project = { id: Number(projectResult.lastInsertRowid) };
      }
      const computedScore = Math.min(100, 78 + (input.address ? 5 : 0) + (input.website ? 6 : 0) + (input.category ? 4 : 0) + (input.rating ? 4 : 0) + (input.openingHours ? 3 : 0));
      const result = db.prepare(`INSERT INTO leads
        (project_id, run_id, source, title, phone, city, category, url, score, status, is_business, discovered_at,
         business_description, business_address, business_website, business_rating, business_review_count, business_hours, business_coordinates, business_email, business_socials,
         business_contact_source, business_contact_basis, business_verified_at, business_provenance)
        VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, 'new', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'visible-public-business', 'public-business', ?, ?)`)
        .run(
          project.id, input.source, input.title, input.phone, input.city, input.category, input.url, computedScore, now,
          input.description, input.address, input.website, input.rating ?? '', input.reviewCount ?? 0, input.openingHours ?? '', input.coordinates ?? '', input.email ?? '', input.socialLinks ?? '',
          now, JSON.stringify(evidence),
        );
      id = Number(result.lastInsertRowid);
    }
    const saved = db.prepare('SELECT * FROM leads WHERE id = ?').get(id) as unknown as ContactRow;
    db.exec('COMMIT');
    return { contact: mapContact(saved), duplicate: Boolean(existing) };
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

/** Saves a quick manual lead/contact entered from the browser extension popup or API. */
export function saveManualLead(db: DatabaseSync, raw: unknown): { id: number; phone: string; title: string; city: string; duplicate: boolean } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('اطلاعات ثبت دستی معتبر نیست.');
  const input = raw as Record<string, unknown>;
  const title = text(input.title, 240, 'نام یا عنوان');
  if (title.length < 2) throw new Error('نام یا عنوان کسب‌وکار باید حداقل ۲ حرف باشد.');
  const phone = normalizeIranianPhone(text(input.phone, 80, 'شمارهٔ تماس'));
  if (!phone) throw new Error('شمارهٔ تماس ایرانی معتبر نیست.');
  const explicitCity = text(input.city, 100, 'شهر');
  const city = explicitCity || inferIranCityFromText(title) || iranPhoneAreaInfo(phone).city;
  const category = text(input.category, 160, 'دسته‌بندی');
  const note = text(input.note, 1000, 'یادداشت');
  const address = text(input.address, 500, 'نشانی');
  const description = text(input.description, 2000, 'توضیحات');
  const rawWebsite = text(input.website, 2048, 'وب‌سایت');
  let website = '';
  if (rawWebsite) {
    try { website = validatePublicUrl(rawWebsite).toString(); } catch { website = ''; }
  }
  const rawSource = text(input.source, 40, 'منبع');
  const allowedManualSources = new Set(['manual', 'generic', 'divar', 'sheypoor', 'iran-tejarat', 'niyazban', 'google-maps', 'neshan', 'balad', 'avval']);
  const source = allowedManualSources.has(rawSource) ? rawSource : 'manual';
  const rawUrl = text(input.url, 2048, 'لینک');
  let url = `https://lead-radar.local/manual/${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  if (rawUrl) {
    try { url = validatePublicUrl(rawUrl).toString(); } catch { /* fallback to local manual marker */ }
  }
  ensureBusinessContactSchema(db);
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db.prepare('SELECT id, city, note, business_address, business_website, business_description FROM leads WHERE phone = ? ORDER BY id LIMIT 1').get(phone) as { id: number; city: string; note: string; business_address: string; business_website: string; business_description: string } | undefined;
    if (existing) {
      db.prepare(`UPDATE leads SET
        city = CASE WHEN city = '' THEN ? ELSE city END,
        note = CASE WHEN ? != '' AND note = '' THEN ? ELSE note END,
        business_address = CASE WHEN business_address = '' AND ? != '' THEN ? ELSE business_address END,
        business_website = CASE WHEN business_website = '' AND ? != '' THEN ? ELSE business_website END,
        business_description = CASE WHEN business_description = '' AND ? != '' THEN ? ELSE business_description END
        WHERE id = ?`)
        .run(city, note, note, address, address, website, website, description, description, existing.id);
      db.exec('COMMIT');
      return { id: existing.id, phone, title, city: existing.city || city, duplicate: true };
    }
    let project = db.prepare("SELECT id FROM projects WHERE source = 'manual' AND name = 'ثبت دستی افزونه' AND campaign_id IS NULL ORDER BY id LIMIT 1").get() as { id: number } | undefined;
    if (!project) {
      const projectResult = db.prepare(`INSERT INTO projects
        (campaign_id, name, target_url, source, city, keywords, max_pages, delay_ms, status, created_at, updated_at)
        VALUES (NULL, 'ثبت دستی افزونه', 'https://lead-radar.local/manual', 'manual', '', '[]', 1, 30000, 'paused', ?, ?)`)
        .run(now, now);
      project = { id: Number(projectResult.lastInsertRowid) };
    }
    const res = db.prepare(`INSERT INTO leads
      (project_id, run_id, source, title, phone, city, category, url, score, status, is_business, discovered_at, note,
       business_address, business_website, business_description,
       business_contact_source, business_contact_basis, business_verified_at)
      VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 80, 'new', 1, ?, ?, ?, ?, ?, 'manual-extension', 'direct-consent', ?)`)
      .run(project.id, source, title, phone, city, category, url, now, note, address, website, description, now);
    db.exec('COMMIT');
    return { id: Number(res.lastInsertRowid), phone, title, city, duplicate: false };
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

export type BusinessContactFilters = { source?: string; city?: string; category?: string; search?: string; limit?: number };

export function listBusinessContacts(db: DatabaseSync, filters: BusinessContactFilters = {}): BusinessContact[] {
  ensureBusinessContactSchema(db);
  const where = ["business_contact_source = 'visible-public-business'"];
  const params: Array<string | number> = [];
  if (filters.source && mapSources.has(filters.source as BusinessSourceId)) {
    where.push("EXISTS (SELECT 1 FROM json_each(leads.business_provenance) WHERE json_extract(value, '$.source') = ?)"); params.push(filters.source);
  }
  if (filters.city) { where.push('city = ?'); params.push(filters.city); }
  if (filters.category) {
    const escaped = filters.category.replace(/[\\%_]/g, '\\$&');
    where.push("category LIKE ? ESCAPE '\\'");
    params.push(`%${escaped}%`);
  }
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
    status: contact.status, note: contact.note ?? '', saved_at: contact.discoveredAt,
    address: contact.address, website: contact.website,
    rating: contact.rating, review_count: contact.reviewCount, opening_hours: contact.openingHours,
    coordinates: contact.coordinates, email: contact.email, social_links: contact.socialLinks,
    contact_source: contact.contactSource,
    verified_at: contact.verifiedAt, provenance: JSON.stringify(contact.provenance),
    attributes: JSON.stringify([
      { label: 'نشانی', value: contact.address }, { label: 'وب‌سایت', value: contact.website },
      ...(contact.rating ? [{ label: 'امتیاز گوگل', value: `${contact.rating}${contact.reviewCount ? ` (${contact.reviewCount} نظر)` : ''}` }] : []),
      ...(contact.openingHours ? [{ label: 'ساعات کاری', value: contact.openingHours }] : []),
      ...(contact.coordinates ? [{ label: 'مختصات جغرافیایی', value: contact.coordinates }] : []),
      ...(contact.email ? [{ label: 'ایمیل', value: contact.email }] : []),
      ...(contact.socialLinks ? [{ label: 'شبکه‌های اجتماعی', value: contact.socialLinks }] : []),
      { label: 'روش ثبت', value: contact.contactSource }, { label: 'زمان تأیید', value: contact.verifiedAt },
      { label: 'شواهد منبع', value: contact.provenance.map(item => `${sourceLabels[item.source]}: ${item.url}`).join('\n') },
    ].filter(item => item.value)),
  }));
}
