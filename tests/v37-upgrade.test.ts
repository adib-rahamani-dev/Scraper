import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright-core';
import ExcelJS from 'exceljs';
import { worker } from './helpers/extension-worker.js';
import { inferIranCityFromText, iranPhoneAreaInfo } from '../src/shared/iran-geography.js';
import { extractPage } from '../src/server/extractor.js';
import { canonicalBusinessUrl } from '../src/server/policy.js';
import { saveBusinessContact, listBusinessContacts } from '../src/server/business-intake.js';
import { adsWorkbook } from '../src/server/excel-export.js';

process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), 'lead-radar-v37-')), 'test.db');
const {
  DEFAULT_RATE_LIMITS,
  getRateLimitConfig,
  saveRateLimitConfig,
  createProject,
  createRun,
  insertLead,
  listLeads,
  updateLeadNote,
  updateLeadStatus,
  bulkUpdateLeadsStatus,
  deleteLeadsByIds,
  saveGooglePlacesApiKey,
  googlePlacesStatus,
} = await import('../src/server/db.js');
const { saveCapturedBatch, bulkUpdateCapturedAds, deleteCapturedAdsByIds, listCapturedAds } = await import('../src/server/cloud-capture.js');

describe('v3.7 rate limit, geography, extractor, CRM & extension upgrades', () => {
  it('persists and clamps hard-locked rate limit config and per-source overrides (A1)', () => {
    const saved = saveRateLimitConfig({
      crawlDelayMs: 3_000,
      crawlJitterMs: 2_500,
      maxConcurrency: 4,
      maxPagesPerJob: 120,
      browserIntervalMs: 4_000,
      hourlyBrowserLimit: 150,
      maxBrowserAds: 50,
      adaptiveBackoff: false,
      perSourceLimits: {
        sheypoor: { intervalMs: 6_000, hourlyLimit: 90, maxAds: 45 },
        'iran-tejarat': { intervalMs: 22_000, hourlyLimit: 60 },
        'google-maps': { intervalMs: 500, hourlyLimit: 999 }, // must hard-clamp
        unknown: { intervalMs: 5_000 }, // should drop unknown source
      },
    });
    expect(saved).toMatchObject({
      crawlDelayMs: 15_000,
      crawlJitterMs: 2_500,
      maxConcurrency: 2,
      maxPagesPerJob: 50,
      browserIntervalMs: 30_000,
      hourlyBrowserLimit: 20,
      maxBrowserAds: 20,
      adaptiveBackoff: false,
    });
    expect(saved.perSourceLimits?.sheypoor).toEqual({ intervalMs: 30_000, hourlyLimit: 20, maxAds: 20 });
    expect(saved.perSourceLimits?.['iran-tejarat']).toEqual({ intervalMs: 22_000, hourlyLimit: 20 });
    expect(saved.perSourceLimits?.['google-maps']).toEqual({ intervalMs: 30_000, hourlyLimit: 20 });
    expect(saved.perSourceLimits?.unknown).toBeUndefined();
    expect(getRateLimitConfig().hourlyBrowserLimit).toBe(20);
    saveRateLimitConfig(DEFAULT_RATE_LIMITS);
  });

  it('infers Iranian cities and phone area provinces accurately', () => {
    expect(iranPhoneAreaInfo('09123456789')).toMatchObject({ type: 'mobile', label: 'موبایل' });
    expect(iranPhoneAreaInfo('02188776655')).toMatchObject({ type: 'landline', province: 'تهران', city: 'تهران' });
    expect(iranPhoneAreaInfo('05138401234')).toMatchObject({ type: 'landline', province: 'خراسان رضوی', city: 'مشهد' });
    expect(inferIranCityFromText('خیابان احمدآباد، مشهد، پلاک ۱۲')).toBe('مشهد');
    expect(inferIranCityFromText('Vanak Square, Tehran, Iran')).toBe('تهران');
  });

  it('extracts JSON-LD, WhatsApp, email, and inferred city from public HTML while protecting browser-only URLs', () => {
    const html = `
      <html>
        <head>
          <script type="application/ld+json">{"@type":"LocalBusiness","telephone":"+98 21 8877 6655","email":"sales@example.ir","address":"تهران، ولیعصر"}</script>
        </head>
        <body>
          <main>
            <h1>شرکت صنایع پلاستیک</h1>
            <a href="https://wa.me/989123456789">واتساپ</a>
            <a href="https://instagram.com/example_co">اینستاگرام</a>
          </main>
        </body>
      </html>
    `;
    const extracted = extractPage(html, new URL('https://example.ir/company'));
    expect(extracted.phones).toEqual(expect.arrayContaining(['02188776655', '09123456789']));
    expect(extracted.email).toBe('sales@example.ir');
    expect(extracted.city).toBe('تهران');
    expect(extracted.socialLinks?.some(l => l.includes('instagram.com'))).toBe(true);

    const blocked = extractPage(html, new URL('https://www.google.com/maps/place/Example'));
    expect(blocked.phones).toEqual([]);
  });

  it('supports avval.ir canonicalization, rich business metadata, and multi-sheet Excel summary option', async () => {
    expect(canonicalBusinessUrl('avval', 'https://www.avval.ir/profile/shop-123?utm_source=x#top')).toBe('https://avval.ir/profile/shop-123');
    expect(() => canonicalBusinessUrl('avval', 'https://avval.ir/search/کیف')).toThrow('جستجو');

    const { db } = await import('../src/server/db.js');
    const saved = saveBusinessContact(db, {
      source: 'google-maps',
      title: 'گالری چوب مدرن',
      url: 'https://www.google.com/maps/place/Wood-Gallery/@35.71,51.41,17z',
      phone: '02144556677',
      category: 'فروشگاه مبلمان',
      address: 'تهران، سعادت آباد، بلوار دریا',
      city: '',
      website: 'https://example.ir',
      description: '',
      rating: '4.8',
      reviewCount: 142,
      openingHours: '۹ تا ۲۱',
      coordinates: '35.710000, 51.410000',
      contactSource: 'visible-public-business',
      confirmed: true,
    });
    expect(saved.contact.city).toBe('تهران');
    expect(saved.contact.rating).toBe('4.8');
    expect(saved.contact.reviewCount).toBe(142);

    const contacts = listBusinessContacts(db, { search: 'گالری چوب' });
    expect(contacts[0]?.openingHours).toBe('۹ تا ۲۱');

    const bytes = await adsWorkbook([{
      title: saved.contact.title,
      source: 'google-maps',
      url: saved.contact.url,
      topic: '',
      city: saved.contact.city,
      region: '',
      price: '',
      description: '',
      phone: saved.contact.phone,
      status: 'new',
      note: 'مشتری ویژه',
      saved_at: saved.contact.discoveredAt,
      rating: '4.8',
      review_count: 142,
      opening_hours: '۹ تا ۲۱',
      coordinates: '35.710000, 51.410000',
    }], 'گزارش', { includeSummary: true });

    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes as unknown as Parameters<typeof book.xlsx.load>[0]);
    expect(book.worksheets).toHaveLength(2);
    expect(book.worksheets[1]?.name).toBe('خلاصه گزارش');
  });

  it('supports lead notes, bulk CRM actions, and masked Google Places API key storage', () => {
    const project = createProject({ name: 'تست CRM', targetUrl: 'https://example.ir', source: 'generic', city: 'تهران', keywords: ['تست'], maxPages: 5, delayMs: 2000 });
    const run = createRun(project.id);
    insertLead({ projectId: project.id, runId: run.id, source: 'generic', title: 'سرنخ ۱', phone: '09120001122', city: 'تهران', category: 'صنعت', url: 'https://example.ir/1', score: 80, isBusiness: true });
    insertLead({ projectId: project.id, runId: run.id, source: 'generic', title: 'سرنخ ۲', phone: '09120003344', city: 'تهران', category: 'صنعت', url: 'https://example.ir/2', score: 85, isBusiness: true });

    const leads = listLeads({ projectId: project.id });
    expect(leads).toHaveLength(2);
    expect(updateLeadNote(leads[0]!.id, 'تماس فردا ساعت ۱۰')).toBe(true);
    expect(updateLeadStatus(leads[0]!.id, 'qualified', 'یادداشت جدید')).toBe(true);
    expect(listLeads({ projectId: project.id }).find(l => l.id === leads[0]!.id)).toMatchObject({ status: 'qualified', note: 'یادداشت جدید' });

    expect(bulkUpdateLeadsStatus(leads.map(l => l.id), 'contacted')).toBe(2);
    expect(listLeads({ projectId: project.id }).every(l => l.status === 'contacted')).toBe(true);
    expect(deleteLeadsByIds([leads[1]!.id])).toBe(1);
    expect(listLeads({ projectId: project.id })).toHaveLength(1);

    saveCapturedBatch('divar', [{ title: 'آگهی بالک ۱', url: 'https://divar.ir/v/bulk-test/1' }, { title: 'آگهی بالک ۲', url: 'https://divar.ir/v/bulk-test/2' }], 'search');
    const ads = listCapturedAds({ search: 'بالک' });
    expect(bulkUpdateCapturedAds(ads.map(a => a.id), 'done')).toBe(2);
    expect(deleteCapturedAdsByIds([ads[0]!.id])).toBe(1);

    expect(saveGooglePlacesApiKey('AIzaSyTestKey1234567890ABCDEF')).toMatchObject({ configured: true });
    expect(googlePlacesStatus().hint).toContain('AIzaSy');
    expect(saveGooglePlacesApiKey('')).toEqual({ configured: false, hint: '' });
  });

  it('enforces hard-locked rate limits and disables quota reset in extension service worker', async () => {
    const w = worker();
    const panel = { id: 'test', url: 'http://127.0.0.1:4300/' };
    const cfgRes = await w.send({
      action: 'configure-rate-limit',
      rateLimit: { browserIntervalMs: 3_000, hourlyBrowserLimit: 100, maxBrowserAds: 45, perSourceLimits: { sheypoor: { intervalMs: 5_000, hourlyLimit: 80 } } },
    }, panel);
    expect(cfgRes.result.ok).toBe(true);
    const sheypoorStat = cfgRes.result.sources.find((s: any) => s.source === 'sheypoor');
    expect(sheypoorStat).toMatchObject({ hourlyLimit: 20, intervalMs: 30_000, remaining: 20 });

    // Verify hourly cap cannot exceed 20
    const times = Array.from({ length: 25 }, (_, i) => Date.now() - i * 1000);
    w.local['capture-hour-divar'] = times;
    const statusRes = await w.send({ action: 'rate-limit-status' }, panel);
    const divarStat = statusRes.result.sources.find((s: any) => s.source === 'divar');
    expect(divarStat).toMatchObject({ usedInLastHour: 25, hourlyLimit: 20, remaining: 0 });

    // Reset quota bypass must be removed/rejected
    const resetRes = await w.send({ action: 'reset-rate-limit', source: 'divar' }, panel);
    expect(resetRes.error).toBeTruthy();
    const afterReset = await w.send({ action: 'rate-limit-status' }, panel);
    expect(afterReset.result.sources.find((s: any) => s.source === 'divar').usedInLastHour).toBe(25);
  });
});

describe('browser DOM readers for Sheypoor, Google Maps & Ketabe Avval', () => {
  let browser: Browser;
  beforeAll(async () => { browser = await chromium.launch({ channel: 'chrome', headless: true }); });
  afterAll(async () => { await browser?.close(); });

  async function fixture(url: string, html: string): Promise<Page> {
    const page = await browser.newPage();
    await page.route('**/*', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8">' + html }));
    await page.goto(url);
    return page;
  }

  const pageReader = readFileSync('extension/page-reader.js', 'utf8');
  const businessReader = readFileSync('extension/business-reader.js', 'utf8');

  it('parses Sheypoor 2-part city/region accurately and detects revealed button phones', async () => {
    const page = await fixture('https://www.sheypoor.com/v/sofa-12345.html', `
      <main>
        <h1>مبل راحتی هفت نفره</h1>
        <div>دقایقی پیش در تهران، سعادت آباد</div>
        <strong>۱۸,۰۰۰,۰۰۰ تومان</strong>
        <button id="call">تماس با ۰۹۱۲۳۴۵۶۷۸۹</button>
        <div><span>توضیحات:</span><p>تمیز و در حد نو</p></div>
      </main>
    `);
    await page.evaluate(pageReader);
    const detail = await page.evaluate(() => (globalThis as any).LeadRadarReader.detail());
    expect(detail.city).toBe('تهران');
    expect(detail.region).toBe('سعادت آباد');
    const phones = await page.evaluate(() => (globalThis as any).LeadRadarReader.contactPhones());
    expect(phones).toEqual(['09123456789']);
    await page.close();
  });

  it('handles Google Maps dual-h1, copy-phone Io6YTe button, rating, coordinates & search scan', async () => {
    const placePage = await fixture('https://www.google.com/maps/place/Test-Cafe/@35.7219,51.3347,17z', `
      <header><h1>Google Maps</h1></header>
      <div role="main">
        <h1 class="DUwDvf">کافه رستوران باغ</h1>
        <div class="F7nice"><span aria-hidden="true">4.7</span><span aria-label="128 نظر"></span></div>
        <button data-item-id="phone:tel:IGNORE" aria-label="کپی کردن شماره تلفن"><div class="Io6YTe">۰۲۱ ۸۸۷۷ ۶۶۵۵</div></button>
        <button data-item-id="address" aria-label="کپی کردن نشانی"><div class="Io6YTe">تهران، شهرک غرب، بلوار دادمان</div></button>
        <button class="DkEaL">کافه</button>
        <div data-item-id="oh">۸ صبح تا ۱۱ شب</div>
      </div>
    `);
    await placePage.evaluate(businessReader);
    const place = await placePage.evaluate(() => (globalThis as any).LeadRadarBusinessReader.read());
    expect(place).toMatchObject({
      source: 'google-maps',
      title: 'کافه رستوران باغ',
      phone: '02188776655',
      address: 'تهران، شهرک غرب، بلوار دادمان',
      category: 'کافه',
      rating: '4.7',
      reviewCount: 128,
      openingHours: '۸ صبح تا ۱۱ شب',
      coordinates: '35.7219, 51.3347',
    });
    await placePage.close();

    const searchPage = await fixture('https://www.google.com/maps/search/?api=1&query=cafe', `
      <div role="feed">
        <div class="Nv2PK"><a class="hfpxzc" href="https://www.google.com/maps/place/Cafe-One" aria-label="کافه یک"></a><span class="MW4etd">4.5</span><div>02122334455</div></div>
        <div class="Nv2PK"><a class="hfpxzc" href="https://www.google.com/maps/place/Cafe-Two" aria-label="کافه دو"></a></div>
      </div>
    `);
    await searchPage.evaluate(businessReader);
    const scanned = await searchPage.evaluate(() => (globalThis as any).LeadRadarBusinessReader.scanSearchResults(10));
    expect(scanned.items).toHaveLength(2);
    expect(scanned.items[0]).toMatchObject({ title: 'کافه یک', rating: '4.5', visiblePhone: '02122334455' });
    await searchPage.close();
  });

  it('extracts Ketabe Avval (avval.ir) business details cleanly', async () => {
    const page = await fixture('https://avval.ir/profile/printing-house', `
      <main>
        <h1>چاپخانه دیجیتال بهار</h1>
        <a href="tel:02166554433">021-66554433</a>
        <dl><dt>آدرس</dt><dd>تهران، خیابان انقلاب</dd></dl>
        <span data-business-category>چاپ و تبلیغات</span>
      </main>
    `);
    await page.evaluate(businessReader);
    const data = await page.evaluate(() => (globalThis as any).LeadRadarBusinessReader.read());
    expect(data).toMatchObject({
      source: 'avval',
      title: 'چاپخانه دیجیتال بهار',
      phone: '02166554433',
      address: 'تهران، خیابان انقلاب',
      category: 'چاپ و تبلیغات',
    });
    await page.close();
  });
});
