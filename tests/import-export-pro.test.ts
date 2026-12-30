import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-impexp-'));
process.env.DATABASE_PATH = join(tempDir, 'impexp.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('pro CSV/XLSX import & export studio (Item 16)', () => {
  it('auto-maps Persian headers, previews duplicates, commits unique rows, and serves print/sheets/encrypted exports', async () => {
    const { parseCsvRows, suggestColumnMapping, installImportExportProRoutes } = await import('../src/server/import-export-pro.js');
    const { decryptExportArchive } = await import('../src/server/data-safety.js');

    const csv = '\uFEFFعنوان,شماره موبایل,شهر,صنف\n"کلینیک بهار",۰۹۰۰۰۰۰۷۰۰۱,تهران,کلینیک\n"کلینیک تکراری",09000007001,تهران,کلینیک\n"فروشگاه امید",09000007002,شیراز,فروشگاه\n"بی‌شماره",,اصفهان,خدمات\n';
    const parsed = parseCsvRows(csv);
    expect(parsed.rows).toHaveLength(4);
    const map = suggestColumnMapping(parsed.headers);
    expect(map.title).toBe('عنوان');
    expect(map.phone).toBe('شماره موبایل');

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    installImportExportProRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const prevRes = await fetch(`${base}/api/import/preview`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ format: 'csv', content: csv }),
      });
      const prev = (await prevRes.json()) as { newCount: number; duplicateCount: number; invalidCount: number };
      expect(prev.newCount).toBe(2);
      expect(prev.duplicateCount).toBe(1);
      expect(prev.invalidCount).toBe(1);

      const commitRes = await fetch(`${base}/api/import/commit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ format: 'csv', content: csv }),
      });
      expect(commitRes.status).toBe(201);
      expect(((await commitRes.json()) as { inserted: number }).inserted).toBe(2);

      // Second preview sees both as duplicates!
      const prev2 = await (await fetch(`${base}/api/import/preview`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ format: 'csv', content: csv }),
      })).json() as { newCount: number; duplicateCount: number };
      expect(prev2.newCount).toBe(0);
      expect(prev2.duplicateCount).toBe(3);

      // Google Sheets CSV
      const shRes = await fetch(`${base}/api/export/pro/sheets-csv?city=تهران`);
      const shText = await shRes.text();
      expect(shText).toContain('کلینیک بهار');
      expect(shText).not.toContain('فروشگاه امید');

      // Print-ready sheet
      const prRes = await fetch(`${base}/api/export/pro/print-sheet.html`);
      expect(await prRes.text()).toContain('window.print()');

      // Encrypted filtered export
      const encRes = await fetch(`${base}/api/export/pro/encrypted`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'ExportPassword!99', city: 'شیراز' }),
      });
      const env = (await encRes.json()) as Parameters<typeof decryptExportArchive>[0];
      const plain = JSON.parse(decryptExportArchive(env, 'ExportPassword!99').toString('utf8'));
      expect(plain).toHaveLength(1);
      expect(plain[0].title).toBe('فروشگاه امید');
    } finally {
      server.close();
    }
  });
});
