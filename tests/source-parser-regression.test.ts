import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ALL_SELECTOR_SOURCE_IDS,
  SELECTOR_REGISTRY_VERSION,
  SOURCE_SELECTOR_REGISTRY,
  redactDiagnosticText,
} from '../src/shared/selector-registry.js';
import { extractPage } from '../src/server/extractor.js';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-src-health-'));
process.env.DATABASE_PATH = join(tempDir, 'test.db');

const pageReaderScript = readFileSync('extension/page-reader.js', 'utf8');
const businessReaderScript = readFileSync('extension/business-reader.js', 'utf8');

function readFixture(name: string): string {
  return readFileSync(join('tests/fixtures/sources', name), 'utf8');
}

describe('source parser registry & regression fixtures (all 8 sources)', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
  });

  afterAll(async () => {
    await browser?.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  async function openFixture(url: string, html: string): Promise<Page> {
    const page = await browser.newPage();
    await page.route('**/*', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }),
    );
    await page.goto(url);
    return page;
  }

  it('registers versioned primary + fallback selectors for every built-in source', () => {
    expect(ALL_SELECTOR_SOURCE_IDS).toEqual([
      'divar',
      'sheypoor',
      'iran-tejarat',
      'niyazban',
      'google-maps',
      'neshan',
      'balad',
      'avval',
    ]);
    for (const id of ALL_SELECTOR_SOURCE_IDS) {
      const spec = SOURCE_SELECTOR_REGISTRY[id];
      expect(spec.version).toBe(SELECTOR_REGISTRY_VERSION);
      expect(spec.label.length).toBeGreaterThan(1);
      expect(spec.cards.primary.length).toBeGreaterThan(0);
      expect(spec.cards.fallback.length).toBeGreaterThan(0);
      expect(spec.title.primary.length).toBeGreaterThan(0);
      expect(spec.phone.primary.length).toBeGreaterThan(0);
    }
  });

  it('extracts iran-tejarat fixture with primary selector tier', () => {
    const data = extractPage(readFixture('iran-tejarat.html'), new URL('https://iran-tejarat.com/k-pump.html'));
    expect(data.selectorVersion).toBe(SELECTOR_REGISTRY_VERSION);
    expect(data.selectorTier).toBe('primary');
    expect(data.leadCandidates).toHaveLength(2);
    expect(data.leadCandidates[0]?.phones).toEqual(['02100001001']);
    expect(data.leadCandidates[1]?.phones).toEqual(['09000001002']);
  });

  it('extracts niyazban fixture via fallback selector tier when primary markup changes', () => {
    const data = extractPage(readFixture('niyazban.html'), new URL('https://niyazban.ir/search?q=print'));
    expect(data.selectorVersion).toBe(SELECTOR_REGISTRY_VERSION);
    expect(data.selectorTier).toBe('fallback');
    expect(data.leadCandidates).toHaveLength(1);
    expect(data.leadCandidates[0]?.title).toContain('بسته‌بندی');
    expect(data.leadCandidates[0]?.phones).toEqual(['09000001003']);
  });

  it('extracts divar & sheypoor fixtures via page-reader.js with selectorVersion', async () => {
    const divarPage = await openFixture('https://divar.ir/s/tehran?q=desk', readFixture('divar.html'));
    await divarPage.evaluate(pageReaderScript);
    const divarRes = await divarPage.evaluate(() => (globalThis as any).LeadRadarReader.search(10));
    expect(divarRes.selectorVersion).toBe(SELECTOR_REGISTRY_VERSION);
    expect(divarRes.selectorTier).toBe('primary');
    expect(divarRes.items[0].title).toContain('میز اداری');
    await divarPage.close();

    const sheypoorPage = await openFixture('https://www.sheypoor.com/s/tehran?q=chair', readFixture('sheypoor.html'));
    await sheypoorPage.evaluate(pageReaderScript);
    const sheypoorRes = await sheypoorPage.evaluate(() => (globalThis as any).LeadRadarReader.search(10));
    expect(sheypoorRes.selectorVersion).toBe(SELECTOR_REGISTRY_VERSION);
    expect(sheypoorRes.selectorTier).toBe('primary');
    expect(sheypoorRes.items[0].title).toContain('صندلی اداری');
    await sheypoorPage.close();
  });

  it('extracts google-maps, neshan, balad, and avval fixtures via business-reader.js', async () => {
    const cases = [
      { file: 'google-maps.html', url: 'https://www.google.com/maps/place/TestCafe/?cid=123456', expectedPhone: '02100001005', source: 'google-maps' },
      { file: 'neshan.html', url: 'https://neshan.org/maps/places/test-pharmacy', expectedPhone: '03100001006', source: 'neshan' },
      { file: 'balad.html', url: 'https://balad.ir/p/test-restaurant', expectedPhone: '05100001007', source: 'balad' },
      { file: 'avval.html', url: 'https://avval.ir/business/test-clinic', expectedPhone: '07100001008', source: 'avval' },
    ];
    for (const c of cases) {
      const page = await openFixture(c.url, readFixture(c.file));
      await page.evaluate(businessReaderScript);
      const res = await page.evaluate(() => (globalThis as any).LeadRadarBusinessReader.read());
      expect(res.source).toBe(c.source);
      expect(res.phone).toBe(c.expectedPhone);
      expect(res.selectorVersion).toBe(SELECTOR_REGISTRY_VERSION);
      await page.close();
    }
  });
});

describe('source health tracking & strict diagnostic redaction', () => {
  it('redacts Persian/Arabic/ASCII phones, emails, bearer tokens, and secrets', () => {
    const dirty = 'Error contacting ۰۹۱۲۳۴۵۶۷۸۹ and +98 912 345 6789 or 021-88990011 mail=user@example.com Bearer eyJhbGciOiJIUzI1NiJ9.abcdef api_key=sk_1234567890abcdef';
    const clean = redactDiagnosticText(dirty, 500);
    expect(clean).not.toContain('۰۹۱۲۳۴۵۶۷۸۹');
    expect(clean).not.toContain('912 345 6789');
    expect(clean).not.toContain('021-88990011');
    expect(clean).not.toContain('user@example.com');
    expect(clean).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(clean).not.toContain('sk_1234567890abcdef');
    expect(clean).toContain('[PHONE_REDACTED]');
    expect(clean).toContain('[EMAIL_REDACTED]');
  });

  it('tracks unknown -> healthy -> degraded -> broken and exports zero PII', async () => {
    const { installSourceHealthRoutes, recordSourceFailure, recordSourceSuccess, getSourceHealthReport } = await import('../src/server/source-health.js');
    const app = express();
    app.use(express.json());
    installSourceHealthRoutes(app);

    recordSourceSuccess('iran-tejarat', { selectorTier: 'primary', itemsFound: 5 });
    expect(getSourceHealthReport().sources.find((s) => s.source === 'iran-tejarat')?.status).toBe('healthy');

    recordSourceFailure('divar', 'Failed near 09123456789 and test@secret.ir Bearer abcdefghij1234', 'selector-mismatch');
    expect(getSourceHealthReport().sources.find((s) => s.source === 'divar')?.status).toBe('degraded');

    recordSourceFailure('divar', 'Second selector mismatch ۰۹۱۲۳۴۵۶۷۸۹', 'selector-mismatch');
    const report = getSourceHealthReport();
    expect(report.brokenSources.some((s) => s.source === 'divar')).toBe(true);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address() as { port: number };
    try {
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/diagnostics/export`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-disposition')).toContain('redacted.json');
      const raw = await res.text();
      expect(raw).not.toContain('09123456789');
      expect(raw).not.toContain('۰۹۱۲۳۴۵۶۷۸۹');
      expect(raw).not.toContain('test@secret.ir');
      expect(raw).not.toContain('abcdefghij1234');
      const parsed = JSON.parse(raw);
      expect(parsed.redacted).toBe(true);
      expect(parsed.schema).toBe('lead-radar-diagnostics-v1');
      expect(parsed.sourceHealth.brokenSources.some((s: any) => s.source === 'divar')).toBe(true);
    } finally {
      server.close();
    }
  });
});
