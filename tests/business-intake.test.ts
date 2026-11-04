import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { businessContactExportAds, enrichBusinessLeads, ensureBusinessContactSchema, listBusinessContacts, normalizeBusinessContact, saveBusinessContact } from '../src/server/business-intake.js';
import { clearLeadBank, restoreLeadBank } from '../src/shared/lead-cleanup.js';

const databases: DatabaseSync[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });
function fixture(): DatabaseSync {
  const db = new DatabaseSync(':memory:'); databases.push(db);
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id INTEGER, name TEXT, target_url TEXT, source TEXT, city TEXT, keywords TEXT, max_pages INTEGER, delay_ms INTEGER, status TEXT, created_at TEXT, updated_at TEXT);
    CREATE TABLE runs (id INTEGER PRIMARY KEY, status TEXT);
    CREATE TABLE leads (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER REFERENCES projects(id), run_id INTEGER, source TEXT, title TEXT, phone TEXT, city TEXT DEFAULT '', category TEXT DEFAULT '', url TEXT, score INTEGER DEFAULT 50, status TEXT DEFAULT 'new', is_business INTEGER DEFAULT 0, discovered_at TEXT, UNIQUE(project_id,phone));`);
  return db;
}
const contact = {
  source: 'balad', title: 'فروشگاه آزمایشی کیف', url: 'https://balad.ir/p/test-business?utm_source=radar', phone: '+98 912 345 6789',
  city: 'تهران', category: 'کیف و لوازم مدرسه', address: 'تهران، خیابان آزمایشی', website: 'https://example.com', description: 'دادهٔ آزمایشی برای تست؛ اطلاعات مشتری نیست.',
  contactSource: 'visible-public-business', confirmed: true,
};

describe('local selected-public-business intake', () => {
  it('normalizes the selected business and never infers a phone from descriptions', () => {
    expect(normalizeBusinessContact(contact)).toMatchObject({ source: 'balad', phone: '09123456789', url: 'https://balad.ir/p/test-business' });
    expect(() => normalizeBusinessContact({ ...contact, phone: '', description: 'تلفن 09123456789' })).toThrow('شماره');
    for (const phone of ['0912XXX6789', '0912', 'تلفن: 09123456789', '09123456789,09331112233']) expect(() => normalizeBusinessContact({ ...contact, phone })).toThrow('شماره');
    expect(() => normalizeBusinessContact({ ...contact, confirmed: false })).toThrow('تأیید');
    expect(() => normalizeBusinessContact({ ...contact, contactSource: 'scraped-description' })).toThrow('تأیید');
    expect(() => normalizeBusinessContact({ ...contact, url: 'https://evil.com/p/test-business' })).toThrow('لینک');
    expect(() => normalizeBusinessContact({ ...contact, website: 'http://127.0.0.1/private' })).toThrow('IP');
  });

  it('stores structured rows in the existing lead bank with no runnable crawl', () => {
    const db = fixture(); const result = saveBusinessContact(db, contact);
    expect(result.duplicate).toBe(false);
    expect(result.contact).toMatchObject({ phone: '09123456789', address: contact.address, category: contact.category, contactBasis: 'public-business' });
    expect(result.contact.provenance).toHaveLength(1);
    expect(db.prepare('SELECT status,max_pages FROM projects').get()).toMatchObject({ status: 'paused', max_pages: 1 });
    expect(listBusinessContacts(db, { city: 'تهران', search: 'مدرسه' })).toHaveLength(1);
    expect(listBusinessContacts(db, { search: 'كيف ۰۹۱۲۳۴' })).toHaveLength(1);
    expect(listBusinessContacts(db, { search: 'مدرسه ناموجود' })).toHaveLength(0);
    expect(listBusinessContacts(db, { source: 'neshan' })).toHaveLength(0);
    ensureBusinessContactSchema(db); expect(listBusinessContacts(db)).toHaveLength(1);
  });

  it('dedupes canonical URLs and phone across providers while retaining evidence and CRM state', () => {
    const db = fixture(); const first = saveBusinessContact(db, contact);
    db.prepare("UPDATE leads SET status = 'contacted' WHERE id = ?").run(first.contact.id);
    expect(saveBusinessContact(db, { ...contact, url: 'https://www.balad.ir/p/test-business/#phone', phone: '۰۹۱۲۳۴۵۶۷۸۹' }).duplicate).toBe(true);
    const another = saveBusinessContact(db, { ...contact, source: 'neshan', url: 'https://neshan.org/maps/places/test-business' });
    expect(another.contact.id).toBe(first.contact.id); expect(another.contact.status).toBe('contacted');
    expect(another.contact.provenance.map(item => item.source)).toEqual(['balad', 'neshan']);
    expect(listBusinessContacts(db, { source: 'neshan' })).toHaveLength(1);
    expect(db.prepare('SELECT COUNT(*) n FROM leads').get()).toMatchObject({ n: 1 });
    expect(() => saveBusinessContact(db, { ...contact, phone: '09331112233' })).toThrow('شمارهٔ دیگری');
    expect(db.prepare('SELECT COUNT(*) n FROM leads').get()).toMatchObject({ n: 1 });
  });

  it('keeps phone and structured evidence in exports, enrichment and reversible bank cleanup', () => {
    const db = fixture(); const result = saveBusinessContact(db, contact);
    const output = businessContactExportAds(db);
    expect(output).toHaveLength(1); expect(output[0]?.phone).toBe('09123456789');
    expect(output[0]?.attributes).toContain(contact.address); expect(output[0]?.attributes).toContain('https://balad.ir/p/test-business');
    const { address: _address, website: _website, ...plain } = result.contact;
    expect(enrichBusinessLeads(db, [plain])[0]?.address).toBe(contact.address);
    expect(clearLeadBank(db, { confirm: true, confirmText: 'من تایید میکنم' })).toMatchObject({ changed: 1 });
    expect(listBusinessContacts(db)).toHaveLength(0);
    expect(restoreLeadBank(db, { confirm: true })).toMatchObject({ changed: 1 });
    expect(listBusinessContacts(db)[0]?.provenance).toHaveLength(1);
    expect(listBusinessContacts(db)[0]?.address).toBe(contact.address);
  });
});
