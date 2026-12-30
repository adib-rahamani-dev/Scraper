import type { Express } from 'express';
import ExcelJS from 'exceljs';
import { createProject, createRun, db, insertLead, listLeads } from './db.js';
import { normalizeIranianPhone } from './extractor.js';
import { safeCsvCell } from '../shared/security.js';
import { evaluatePlanExportLimit } from './plan-guard.js';
import { encryptExportArchive } from './data-safety.js';

export type ColumnMapping = {
  title: string;
  phone: string;
  city?: string;
  category?: string;
  url?: string;
  note?: string;
};

export function parseCsvRows(rawText: string): { headers: string[]; rows: Record<string, string>[] } {
  const text = rawText.replace(/^\uFEFF/, '');
  const table: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') { cell += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i++;
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) table.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((v) => v.length > 0)) table.push(row);

  if (!table.length) return { headers: [], rows: [] };
  const headers = table[0]!.map((h, idx) => h || `col_${idx + 1}`);
  const rows = table.slice(1).map((cols) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => { obj[h] = cols[idx] ?? ''; });
    return obj;
  });
  return { headers, rows };
}

export async function parseXlsxRows(buffer: Buffer): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) return { headers: [], rows: [] };
  const headers: string[] = [];
  const rows: Record<string, string>[] = [];
  ws.eachRow((row, rowNumber) => {
    const values = (row.values as unknown[]).slice(1).map((v) => (v == null ? '' : String(v).trim()));
    if (rowNumber === 1) {
      values.forEach((h, idx) => headers.push(h || `col_${idx + 1}`));
    } else {
      const obj: Record<string, string> = {};
      headers.forEach((h, idx) => { obj[h] = values[idx] ?? ''; });
      if (Object.values(obj).some((v) => v.length > 0)) rows.push(obj);
    }
  });
  return { headers, rows };
}

export function suggestColumnMapping(headers: string[]): ColumnMapping {
  const find = (re: RegExp) => headers.find((h) => re.test(h.trim().toLowerCase())) ?? '';
  return {
    title: find(/عنوان|نام|title|name|business|کسب/),
    phone: find(/شماره|تلفن|موبایل|همراه|phone|mobile|tel/),
    city: find(/شهر|city/) || undefined,
    category: find(/دسته|صنف|category|niche/) || undefined,
    url: find(/لینک|آدرس وب|url|link|website/) || undefined,
    note: find(/یادداشت|توضیح|note/) || undefined,
  };
}

function previewMappedRows(rawRows: Record<string, string>[], mapping: ColumnMapping) {
  const existingPhones = new Set(
    (db.prepare('SELECT phone FROM leads').all() as unknown as Array<{ phone: string }>).map((r) => r.phone),
  );
  const seenInFile = new Set<string>();
  const ready: Array<{ title: string; phone: string; city: string; category: string; url: string; note: string }> = [];
  let duplicateCount = 0;
  let invalidCount = 0;

  for (const r of rawRows) {
    const title = String(r[mapping.title] ?? '').trim().slice(0, 200);
    const rawPhone = String(r[mapping.phone] ?? '').trim();
    const phone = normalizeIranianPhone(rawPhone);
    if (!title || !phone) {
      invalidCount++;
      continue;
    }
    if (existingPhones.has(phone) || seenInFile.has(phone)) {
      duplicateCount++;
      continue;
    }
    seenInFile.add(phone);
    ready.push({
      title,
      phone,
      city: mapping.city ? String(r[mapping.city] ?? '').trim().slice(0, 80) : '',
      category: mapping.category ? String(r[mapping.category] ?? '').trim().slice(0, 80) : '',
      url: mapping.url ? String(r[mapping.url] ?? '').trim().slice(0, 400) : '',
      note: mapping.note ? String(r[mapping.note] ?? '').trim().slice(0, 500) : '',
    });
  }
  return { totalRows: rawRows.length, newCount: ready.length, duplicateCount, invalidCount, ready };
}

function escHtml(v: unknown): string {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function installImportExportProRoutes(app: Express): void {
  app.post('/api/import/preview', async (req, res) => {
    try {
      const b = (req.body ?? {}) as { format?: 'csv' | 'xlsx'; content?: string; mapping?: ColumnMapping };
      const content = String(b.content ?? '');
      if (!content) return res.status(400).json({ error: 'محتوای فایل وارد نشده است.' });
      const parsed = b.format === 'xlsx'
        ? await parseXlsxRows(Buffer.from(content, 'base64'))
        : parseCsvRows(content);
      const suggested = suggestColumnMapping(parsed.headers);
      const mapping = b.mapping?.title && b.mapping?.phone ? b.mapping : suggested;
      const preview = previewMappedRows(parsed.rows, mapping);
      res.json({
        headers: parsed.headers,
        suggestedMapping: suggested,
        usedMapping: mapping,
        totalRows: preview.totalRows,
        newCount: preview.newCount,
        duplicateCount: preview.duplicateCount,
        invalidCount: preview.invalidCount,
        sample: preview.ready.slice(0, 10),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خواندن فایل ورودی ناموفق بود.' });
    }
  });

  app.post('/api/import/commit', async (req, res) => {
    try {
      const b = (req.body ?? {}) as { format?: 'csv' | 'xlsx'; content?: string; mapping?: ColumnMapping; sourceLabel?: string };
      const parsed = b.format === 'xlsx'
        ? await parseXlsxRows(Buffer.from(String(b.content ?? ''), 'base64'))
        : parseCsvRows(String(b.content ?? ''));
      const mapping = b.mapping?.title && b.mapping?.phone ? b.mapping : suggestColumnMapping(parsed.headers);
      if (!mapping.title || !mapping.phone) {
        return res.status(400).json({ error: 'تعیین ستون «عنوان» و «شماره تماس» الزامی است.' });
      }
      const preview = previewMappedRows(parsed.rows, mapping);
      if (!preview.ready.length) {
        return res.json({ ok: true, inserted: 0, duplicateCount: preview.duplicateCount, invalidCount: preview.invalidCount });
      }
      const existingProj = db.prepare("SELECT id FROM projects WHERE source = 'manual' ORDER BY id DESC LIMIT 1").get() as { id: number } | undefined;
      const projId = existingProj
        ? Number(existingProj.id)
        : createProject({
          name: 'ورودی دستی CSV/XLSX',
          targetUrl: 'https://localhost.local',
          source: 'manual',
          city: '',
          keywords: [],
          maxPages: 1,
          delayMs: 15000,
        }).id;
      const run = createRun(projId);
      let inserted = 0;
      const src = String(b.sourceLabel ?? 'import').trim().slice(0, 40) || 'import';
      for (const item of preview.ready) {
        const ok = insertLead({
          projectId: projId,
          runId: run.id,
          source: src,
          title: item.title,
          phone: item.phone,
          city: item.city,
          category: item.category,
          url: item.url || 'https://import.local',
          score: 60,
          isBusiness: true,
          note: item.note,
        });
        if (ok) inserted++;
      }
      res.status(201).json({
        ok: true,
        inserted,
        duplicateCount: preview.duplicateCount,
        invalidCount: preview.invalidCount,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ثبت فایل ورودی انجام نشد.' });
    }
  });

  app.get('/api/export/pro/sheets-csv', (req, res) => {
    const city = String(req.query.city ?? '').trim().toLowerCase();
    const minScore = Number(req.query.minScore) || 0;
    const rows = listLeads({ excludeDemo: req.query.includeDemo !== '1', limit: 100_000 })
      .filter((l) => (!city || l.city.toLowerCase().includes(city)) && l.score >= minScore);
    const gate = evaluatePlanExportLimit(rows.length, req.query as Record<string, unknown>);
    if (!gate.allowed) return res.status(gate.status).json(gate);
    const finalRows = gate.sliceTo !== null ? rows.slice(0, gate.sliceTo) : rows;
    const header = ['عنوان', 'شماره تماس', 'شهر', 'دسته‌بندی', 'منبع', 'امتیاز', 'وضعیت', 'یادداشت', 'لینک', 'تاریخ'];
    const csv = `\uFEFF${[
      header,
      ...finalRows.map((l) => [l.title, l.phone, l.city, l.category, l.source, l.score, l.status, l.note ?? '', l.url, l.discoveredAt]),
    ].map((r) => r.map(safeCsvCell).join(',')).join('\r\n')}`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="lead-radar-sheets-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  });

  app.get('/api/export/pro/print-sheet.html', (req, res) => {
    const city = String(req.query.city ?? '').trim().toLowerCase();
    const rows = listLeads({ excludeDemo: req.query.includeDemo !== '1', limit: 500 })
      .filter((l) => !city || l.city.toLowerCase().includes(city));
    const gate = evaluatePlanExportLimit(rows.length, req.query as Record<string, unknown>);
    if (!gate.allowed) return res.status(gate.status).json(gate);
    const finalRows = gate.sliceTo !== null ? rows.slice(0, gate.sliceTo) : rows;
    const htmlRows = finalRows
      .map((l, idx) => `<tr><td>${idx + 1}</td><td>${escHtml(l.title)}</td><td dir="ltr">${escHtml(l.phone)}</td><td>${escHtml(l.city)}</td><td>${escHtml(l.category)}</td><td>${l.score}</td><td></td></tr>`)
      .join('');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>برگه چاپی سرنخ‌ها</title>
<style>body{font-family:Tahoma,sans-serif;padding:20px}table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #94a3b8;padding:6px;text-align:right}th{background:#f1f5f9}@media print{button{display:none}}</style></head>
<body><h2>برگه پیگیری چاپی سرنخ‌ها (${finalRows.length} ردیف)</h2>
<button onclick="window.print()">چاپ / ذخیره PDF</button>
<table><thead><tr><th>#</th><th>عنوان</th><th>شماره</th><th>شهر</th><th>صنف</th><th>امتیاز</th><th>نتیجه تماس</th></tr></thead><tbody>${htmlRows}</tbody></table></body></html>`);
  });

  app.post('/api/export/pro/encrypted', (req, res) => {
    try {
      const b = (req.body ?? {}) as { password?: string; city?: string; minScore?: number };
      const city = String(b.city ?? '').trim().toLowerCase();
      const minScore = Number(b.minScore) || 0;
      const rows = listLeads({ excludeDemo: true, limit: 100_000 })
        .filter((l) => (!city || l.city.toLowerCase().includes(city)) && l.score >= minScore);
      const env = encryptExportArchive(Buffer.from(JSON.stringify(rows), 'utf8'), String(b.password ?? ''));
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="lead-radar-leads-${new Date().toISOString().slice(0, 10)}.lrenc.json"`);
      res.send(JSON.stringify(env));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'خروجی رمزگذاری‌شده ساخته نشد.' });
    }
  });

  app.get('/api/export/pro/schedule', (_req, res) => {
    const row = db.prepare("SELECT value FROM app_settings WHERE key = 'scheduled_export_config'").get() as { value: string } | undefined;
    const cfg = row ? JSON.parse(row.value) : { enabled: false, intervalHours: 24, format: 'csv', targetDir: '' };
    res.json(cfg);
  });

  app.post('/api/export/pro/schedule', (req, res) => {
    const b = (req.body ?? {}) as { enabled?: boolean; intervalHours?: number; format?: string; targetDir?: string };
    const cfg = {
      enabled: Boolean(b.enabled),
      intervalHours: Math.max(6, Math.min(168, Math.trunc(Number(b.intervalHours) || 24))),
      format: ['csv', 'xlsx', 'encrypted'].includes(String(b.format ?? '')) ? String(b.format) : 'csv',
      targetDir: String(b.targetDir ?? '').trim().slice(0, 260),
    };
    db.prepare(`
      INSERT INTO app_settings (key, value) VALUES ('scheduled_export_config', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(JSON.stringify(cfg));
    res.json({ ok: true, config: cfg });
  });
}
