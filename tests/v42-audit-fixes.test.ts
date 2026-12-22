import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import { afterAll, describe, expect, it, vi } from 'vitest';

const isolatedDir = vi.hoisted(() => {
  const { mkdtempSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join: jn } = require('node:path');
  const dir = mkdtempSync(jn(tmpdir(), 'lr-v42-audit-'));
  process.env.DATABASE_PATH = jn(dir, 'test.db');
  return dir;
});

import {
  neutralizeFormula,
  normalizeIranMobile,
  normalizeSearchText,
  parseClampedInt,
  safeCsvCell,
  safeHttpUrl,
  safeTelHref,
} from '../src/shared/security.js';
import { renderOutreachMessage } from '../src/shared/outreach.js';
import { APP_VERSION, EXTENSION_ID, UPDATE_REPOSITORY } from '../src/shared/app-version.js';
import { isBlockedIpAddress } from '../src/server/policy.js';
import { assertValidPlatform, countSentTodayForPlatform, ensureOutreachSchema } from '../src/server/outreach-db.js';
import { adsWorkbook } from '../src/server/excel-export.js';
import { createVercelAdminApp } from '../src/admin/vercel-admin.js';
import { db } from '../src/server/db.js';

afterAll(() => {
  try {
    db.close();
  } catch { /* ignore */ }
  const { rmSync } = require('node:fs');
  try {
    rmSync(isolatedDir, { recursive: true, force: true });
  } catch { /* ignore */ }
});

describe('v4.0.0 shared security & metadata helpers', () => {
  it('defines unified version, extension ID, and release repo', () => {
    expect(APP_VERSION).toBe('4.0.0');
    expect(EXTENSION_ID).toBe('ggcbalklncacmbkfjlkfcpepnmcgjdpa');
    expect(UPDATE_REPOSITORY).toBe('adib-rahamani-dev/lead-radar-releases');
  });

  it('clamps integer parsing safely without propagating NaN', () => {
    expect(parseClampedInt('42', 10, 1, 100)).toBe(42);
    expect(parseClampedInt('not-a-number', 10, 1, 100)).toBe(10);
    expect(parseClampedInt(null, 10, 1, 100)).toBe(10);
    expect(parseClampedInt(999, 10, 1, 100)).toBe(100);
    expect(parseClampedInt(-5, 10, 1, 100)).toBe(1);
    expect(parseClampedInt(12.9, 10, 1, 100)).toBe(12);
  });

  it('neutralizes CSV/Excel formula injection and quotes cleanly', () => {
    expect(neutralizeFormula('=cmd|"/c calc"!A0')).toBe(`'=cmd|"/c calc"!A0`);
    expect(neutralizeFormula('  +1+1')).toBe(`'  +1+1`);
    expect(neutralizeFormula('@SUM(A1:A2)')).toBe(`'@SUM(A1:A2)`);
    expect(neutralizeFormula('-100')).toBe(`'-100`);
    expect(neutralizeFormula('فروشگاه تهران')).toBe('فروشگاه تهران');
    expect(safeCsvCell('=1+1')).toBe(`"'=1+1"`);
    expect(safeCsvCell('a"b')).toBe(`"a""b"`);
  });

  it('allows only credential-free http/https URLs and safe tel hrefs', () => {
    expect(safeHttpUrl('https://divar.ir/v/test')).toBe('https://divar.ir/v/test');
    expect(safeHttpUrl('http://example.com')).toBe('http://example.com/');
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(safeHttpUrl('https://user:pass@example.com')).toBeNull();
    expect(safeTelHref('۰۹۱۲-۳۴۵-۶۷۸۹')).toBe('tel:09123456789');
    expect(safeTelHref('javascript:alert(1)')).toBeNull();
    expect(safeTelHref('123')).toBeNull();
  });

  it('normalizes Persian/Arabic digits and Iranian mobile numbers', () => {
    expect(normalizeIranMobile('۰۹۱۲ ۳۴۵ ۶۷۸۹')).toBe('09123456789');
    expect(normalizeIranMobile('+98 935 111 2233')).toBe('09351112233');
    expect(normalizeIranMobile('0098٩١٠١٢٣٤٥٦٧')).toBe('09101234567');
    expect(normalizeIranMobile('02188776655')).toBeNull();
    expect(normalizeSearchText('كابينت‌سازي ۰۹۱۲')).toBe('کابینت سازی 0912');
  });
});

describe('v4.0.0 outreach safety and SSRF hardening', () => {
  it('replaces outreach tokens in a single pass without double substitution', () => {
    const rendered = renderOutreachMessage(
      'سلام {نام} از {شهر}',
      { phone: '09123456789', title: '{شهر}', city: 'تهران' },
      () => 0,
    );
    expect(rendered).toBe('سلام {شهر} از تهران');
  });

  it('rejects invalid or traversal platform names', () => {
    expect(assertValidPlatform('whatsapp')).toBe('whatsapp');
    expect(assertValidPlatform('telegram')).toBe('telegram');
    expect(() => assertValidPlatform('../etc')).toThrow();
    expect(() => assertValidPlatform('discord')).toThrow();
  });

  it('uses Tehran day start for daily sent count without crashing', () => {
    ensureOutreachSchema();
    expect(countSentTodayForPlatform('whatsapp')).toBe(0);
  });

  it('blocks expanded IPv4/IPv6 SSRF ranges', () => {
    expect(isBlockedIpAddress('::')).toBe(true);
    expect(isBlockedIpAddress('::1')).toBe(true);
    expect(isBlockedIpAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('::ffff:169.254.169.254')).toBe(true);
    expect(isBlockedIpAddress('100.64.0.1')).toBe(true);
    expect(isBlockedIpAddress('198.18.0.1')).toBe(true);
    expect(isBlockedIpAddress('192.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('224.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('fc00::1')).toBe(true);
    expect(isBlockedIpAddress('fe80::1')).toBe(true);
    expect(isBlockedIpAddress('93.184.216.34')).toBe(false);
    expect(isBlockedIpAddress('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);
  });
});

describe('v4.0.0 Excel formula neutralization & unsafe URL filtering', () => {
  it('neutralizes formula cells and drops javascript: hyperlinks', async () => {
    const buffer = await adsWorkbook([
      {
        source: 'manual',
        title: '=HYPERLINK("http://evil.example","Click")',
        price: '+1000',
        city: 'تهران',
        region: '',
        topic: 'آزمایش',
        description: '@SUM(A1:A2)',
        phone: '09123456789',
        contact_source: 'public-business',
        status: 'new',
        note: '-formula',
        url: 'javascript:alert(1)',
        saved_at: '2026-01-01T00:00:00.000Z',
      },
    ]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    const sheet = wb.worksheets[0]!;
    const rowValues = sheet.getRow(2).values as unknown[];
    const joined = rowValues.map((v) => String(v ?? '')).join('|');
    expect(joined).toContain(`'=HYPERLINK`);
    expect(joined).toContain('ثبت دستی');
    expect(joined).not.toContain('javascript:alert(1)');
  });
});

describe('v4.0.0 companion & updater structural guarantees', () => {
  it('registers /api/messengers routes before static/SPA wildcard fallback', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'companion', 'server.ts'), 'utf8');
    const messengerIdx = src.indexOf('/api/messengers/status');
    const wildcardIdx = src.indexOf('/{*path}');
    expect(messengerIdx).toBeGreaterThan(-1);
    expect(wildcardIdx).toBeGreaterThan(-1);
    expect(messengerIdx).toBeLessThan(wildcardIdx);
  });

  it('never wipes user data directory in Windows Setup.cs', () => {
    const src = readFileSync(join(process.cwd(), 'scripts', 'windows', 'Setup.cs'), 'utf8');
    const cleanBlock = src.slice(src.indexOf('CleanPreviousAppBinaries'));
    expect(cleanBlock.slice(0, 600)).not.toContain('"data"');
  });

  it('keeps INSTALL.txt extension ID synchronized with app-version.ts', () => {
    const installTxt = readFileSync(join(process.cwd(), 'extension', 'INSTALL.txt'), 'utf8');
    expect(installTxt).toContain(EXTENSION_ID);
  });
});

describe('v4.0.0 Vercel admin security headers & XSS protection', () => {
  it('sets security headers, disables inline handlers, and fails closed without auth', async () => {
    const prevPass = process.env.APP_PASSWORD_SHA256;
    const prevSecret = process.env.APP_SESSION_SECRET;
    process.env.APP_PASSWORD_SHA256 = createHash('sha256').update('secret-pass').digest('hex');
    process.env.APP_SESSION_SECRET = 'test-session-secret-0123456789abcdef';

    const app = createVercelAdminApp();
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((r) => server.once('listening', r));
    const { port } = server.address() as { port: number };
    const base = `http://127.0.0.1:${port}`;
    try {
      const pageRes = await fetch(`${base}/`);
      expect(pageRes.status).toBe(200);
      expect(pageRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(pageRes.headers.get('x-frame-options')).toBe('DENY');
      expect(pageRes.headers.get('cache-control')).toContain('no-store');
      const html = await pageRes.text();
      expect(html).not.toMatch(/onclick="/i);
      expect(html).not.toMatch(/onsubmit="/i);

      const unauthRes = await fetch(`${base}/api/admin/customers`);
      expect(unauthRes.status).toBe(401);
    } finally {
      server.close();
      if (prevPass === undefined) delete process.env.APP_PASSWORD_SHA256;
      else process.env.APP_PASSWORD_SHA256 = prevPass;
      if (prevSecret === undefined) delete process.env.APP_SESSION_SECRET;
      else process.env.APP_SESSION_SECRET = prevSecret;
    }
  });
});
