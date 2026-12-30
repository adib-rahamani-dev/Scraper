import type { DatabaseSync } from 'node:sqlite';
import type { Express } from 'express';
import ExcelJS from 'exceljs';
import { db } from './db.js';
import { ensureCrmSchema } from './crm-routes.js';
import { ensureSequenceSchema } from './outreach-sequences.js';

export interface FunnelGroupRow {
  key: string;
  collected: number;
  contacted: number;
  replied: number;
  interested: number;
  won: number;
  conversionRatePct: number;
  totalCost: number;
  totalRevenue: number;
  costPerLead: number | null;
  revenuePerLead: number | null;
  roiPercent: number | null;
}

export interface CampaignFunnelReport {
  generatedAt: string;
  totals: FunnelGroupRow;
  bestRevenueSource: string | null;
  bySource: FunnelGroupRow[];
  byCity: FunnelGroupRow[];
  byCategory: FunnelGroupRow[];
  byMessenger: Array<{ messenger: string; sent: number; replied: number; interested: number }>;
  byTemplate: Array<{ templateKey: string; variant: string; replies: number; interested: number }>;
}

const STAGE_AT_LEAST = {
  contacted: new Set(['contacted', 'replied', 'interested', 'negotiating', 'won']),
  replied: new Set(['replied', 'interested', 'negotiating', 'won']),
  interested: new Set(['interested', 'negotiating', 'won']),
  won: new Set(['won']),
};

function finalizeGroup(key: string, acc: {
  collected: number;
  contacted: number;
  replied: number;
  interested: number;
  won: number;
  totalCost: number;
  totalRevenue: number;
}): FunnelGroupRow {
  const pct = acc.collected > 0 ? Math.round((acc.won / acc.collected) * 1000) / 10 : 0;
  const cpl = acc.collected > 0 && acc.totalCost > 0 ? Math.round(acc.totalCost / acc.collected) : null;
  const rpl = acc.collected > 0 && acc.totalRevenue > 0 ? Math.round(acc.totalRevenue / acc.collected) : null;
  const roi = acc.totalCost > 0 ? Math.round(((acc.totalRevenue - acc.totalCost) / acc.totalCost) * 1000) / 10 : null;
  return { key, ...acc, conversionRatePct: pct, costPerLead: cpl, revenuePerLead: rpl, roiPercent: roi };
}

function buildGrouped(
  rows: Array<{ source: string; city: string; category: string; pipeline_stage: string; deal_value: number; cost_value: number }>,
  picker: (row: { source: string; city: string; category: string }) => string,
): FunnelGroupRow[] {
  const map = new Map<string, { collected: number; contacted: number; replied: number; interested: number; won: number; totalCost: number; totalRevenue: number }>();
  for (const r of rows) {
    const key = picker(r).trim() || 'نامشخص';
    let acc = map.get(key);
    if (!acc) {
      acc = { collected: 0, contacted: 0, replied: 0, interested: 0, won: 0, totalCost: 0, totalRevenue: 0 };
      map.set(key, acc);
    }
    acc.collected++;
    if (STAGE_AT_LEAST.contacted.has(r.pipeline_stage)) acc.contacted++;
    if (STAGE_AT_LEAST.replied.has(r.pipeline_stage)) acc.replied++;
    if (STAGE_AT_LEAST.interested.has(r.pipeline_stage)) acc.interested++;
    if (STAGE_AT_LEAST.won.has(r.pipeline_stage)) {
      acc.won++;
      acc.totalRevenue += Number(r.deal_value ?? 0);
    }
    acc.totalCost += Number(r.cost_value ?? 0);
  }
  return [...map.entries()]
    .map(([key, acc]) => finalizeGroup(key, acc))
    .sort((a, b) => b.totalRevenue - a.totalRevenue || b.won - a.won || b.collected - a.collected);
}

export function buildCampaignFunnelReport(conn: DatabaseSync = db): CampaignFunnelReport {
  ensureCrmSchema(conn);
  ensureSequenceSchema(conn);

  const rows = conn.prepare(`
    SELECT source, city, category, pipeline_stage, deal_value, cost_value
    FROM leads
    WHERE is_demo = 0
  `).all() as unknown as Array<{
    source: string;
    city: string;
    category: string;
    pipeline_stage: string;
    deal_value: number;
    cost_value: number;
  }>;

  const totalAcc = { collected: 0, contacted: 0, replied: 0, interested: 0, won: 0, totalCost: 0, totalRevenue: 0 };
  for (const r of rows) {
    totalAcc.collected++;
    if (STAGE_AT_LEAST.contacted.has(r.pipeline_stage)) totalAcc.contacted++;
    if (STAGE_AT_LEAST.replied.has(r.pipeline_stage)) totalAcc.replied++;
    if (STAGE_AT_LEAST.interested.has(r.pipeline_stage)) totalAcc.interested++;
    if (STAGE_AT_LEAST.won.has(r.pipeline_stage)) {
      totalAcc.won++;
      totalAcc.totalRevenue += Number(r.deal_value ?? 0);
    }
    totalAcc.totalCost += Number(r.cost_value ?? 0);
  }

  const bySource = buildGrouped(rows, (r) => r.source);
  const byCity = buildGrouped(rows, (r) => r.city);
  const byCategory = buildGrouped(rows, (r) => r.category);

  const messengerMap = new Map<string, { sent: number; replied: number; interested: number }>();
  const sentRows = conn.prepare(`
    SELECT c.platform, COUNT(i.id) AS sent
    FROM outreach_items i
    JOIN outreach_campaigns c ON c.id = i.campaign_id
    WHERE i.status = 'sent'
    GROUP BY c.platform
  `).all() as unknown as Array<{ platform: string; sent: number }>;
  for (const s of sentRows) {
    messengerMap.set(s.platform, { sent: Number(s.sent), replied: 0, interested: 0 });
  }
  const repRows = conn.prepare(`
    SELECT platform, COUNT(*) AS replies, SUM(CASE WHEN sentiment = 'interested' THEN 1 ELSE 0 END) AS interested
    FROM outreach_reply_events
    GROUP BY platform
  `).all() as unknown as Array<{ platform: string; replies: number; interested: number }>;
  for (const rp of repRows) {
    const cur = messengerMap.get(rp.platform) ?? { sent: 0, replied: 0, interested: 0 };
    cur.replied += Number(rp.replies);
    cur.interested += Number(rp.interested);
    messengerMap.set(rp.platform, cur);
  }

  const tplRows = conn.prepare(`
    SELECT template_key, variant, COUNT(*) AS replies, SUM(CASE WHEN sentiment = 'interested' THEN 1 ELSE 0 END) AS interested
    FROM outreach_reply_events
    WHERE template_key <> ''
    GROUP BY template_key, variant
    ORDER BY interested DESC, replies DESC
  `).all() as unknown as Array<{ template_key: string; variant: string; replies: number; interested: number }>;

  const topRev = bySource.find((s) => s.totalRevenue > 0);
  return {
    generatedAt: new Date().toISOString(),
    totals: finalizeGroup('all', totalAcc),
    bestRevenueSource: topRev ? topRev.key : null,
    bySource,
    byCity,
    byCategory,
    byMessenger: [...messengerMap.entries()].map(([messenger, v]) => ({ messenger, ...v })),
    byTemplate: tplRows.map((t) => ({
      templateKey: t.template_key,
      variant: t.variant,
      replies: Number(t.replies),
      interested: Number(t.interested),
    })),
  };
}

export async function buildWeeklyReportWorkbook(report: CampaignFunnelReport): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Lead Radar Studio';
  wb.created = new Date();

  const summary = wb.addWorksheet('خلاصه قیف فروش', { views: [{ rightToLeft: true }] });
  summary.columns = [
    { header: 'شاخص', key: 'metric', width: 28 },
    { header: 'مقدار', key: 'value', width: 22 },
  ];
  summary.addRows([
    { metric: 'کل سرنخ‌های واقعی', value: report.totals.collected },
    { metric: 'تماس گرفته‌شده', value: report.totals.contacted },
    { metric: 'پاسخ‌داده', value: report.totals.replied },
    { metric: 'علاقه‌مند', value: report.totals.interested },
    { metric: 'فروش موفق (Won)', value: report.totals.won },
    { metric: 'نرخ تبدیل (%)', value: report.totals.conversionRatePct },
    { metric: 'مجموع هزینه ثبت‌شده', value: report.totals.totalCost },
    { metric: 'مجموع درآمد ثبت‌شده', value: report.totals.totalRevenue },
    { metric: 'پربازده‌ترین منبع درآمدی', value: report.bestRevenueSource ?? 'داده کافی ثبت نشده' },
  ]);

  const srcSheet = wb.addWorksheet('تفکیک منابع و بازده', { views: [{ rightToLeft: true }] });
  srcSheet.columns = [
    { header: 'منبع', key: 'key', width: 20 },
    { header: 'جمع‌آوری', key: 'collected', width: 12 },
    { header: 'تماس', key: 'contacted', width: 10 },
    { header: 'پاسخ', key: 'replied', width: 10 },
    { header: 'علاقه‌مند', key: 'interested', width: 12 },
    { header: 'فروش', key: 'won', width: 10 },
    { header: 'هزینه/سرنخ', key: 'costPerLead', width: 14 },
    { header: 'درآمد/سرنخ', key: 'revenuePerLead', width: 14 },
    { header: 'ROI (%)', key: 'roiPercent', width: 12 },
  ];
  srcSheet.addRows(report.bySource);

  const citySheet = wb.addWorksheet('شهر و صنف', { views: [{ rightToLeft: true }] });
  citySheet.columns = [
    { header: 'گروه', key: 'group', width: 14 },
    { header: 'نام', key: 'key', width: 22 },
    { header: 'سرنخ', key: 'collected', width: 10 },
    { header: 'فروش', key: 'won', width: 10 },
    { header: 'درآمد', key: 'totalRevenue', width: 16 },
  ];
  for (const r of report.byCity) citySheet.addRow({ group: 'شهر', ...r });
  for (const r of report.byCategory) citySheet.addRow({ group: 'صنف', ...r });

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}

function escHtml(v: unknown): string {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function renderPrintableWeeklyReportHtml(report: CampaignFunnelReport): string {
  const rows = report.bySource
    .map(
      (s) =>
        `<tr><td>${escHtml(s.key)}</td><td>${s.collected}</td><td>${s.contacted}</td><td>${s.replied}</td><td>${s.interested}</td><td>${s.won}</td><td>${s.totalCost.toLocaleString('fa-IR')}</td><td>${s.totalRevenue.toLocaleString('fa-IR')}</td></tr>`,
    )
    .join('');
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>گزارش هفتگی قیف فروش</title>
<style>body{font-family:Tahoma,sans-serif;padding:24px;color:#0f172a}table{width:100%;border-collapse:collapse;margin-top:16px}th,td{border:1px solid #cbd5e1;padding:8px;text-align:right}th{background:#f1f5f9}.kpis{display:flex;gap:12px;flex-wrap:wrap}.kpi{border:1px solid #cbd5e1;border-radius:8px;padding:12px 16px;min-width:120px}</style></head>
<body><h1>گزارش هفتگی عملکرد و درآمد — رادار سرنخ</h1>
<p>تاریخ تولید: ${escHtml(report.generatedAt.slice(0, 10))} | پربازده‌ترین منبع: <strong>${escHtml(report.bestRevenueSource ?? 'هنوز فروش ثبت نشده')}</strong></p>
<div class="kpis">
<div class="kpi">سرنخ: <b>${report.totals.collected}</b></div>
<div class="kpi">تماس: <b>${report.totals.contacted}</b></div>
<div class="kpi">پاسخ: <b>${report.totals.replied}</b></div>
<div class="kpi">علاقه‌مند: <b>${report.totals.interested}</b></div>
<div class="kpi">فروش: <b>${report.totals.won}</b></div>
</div>
<table><thead><tr><th>منبع</th><th>سرنخ</th><th>تماس</th><th>پاسخ</th><th>علاقه‌مند</th><th>فروش</th><th>هزینه</th><th>درآمد</th></tr></thead><tbody>${rows}</tbody></table>
<p style="margin-top:20px;font-size:12px;color:#64748b">برای ذخیره PDF از منوی چاپ مرورگر (Ctrl+P) گزینه Save as PDF را انتخاب کنید.</p>
</body></html>`;
}

export function installCampaignAnalyticsRoutes(app: Express): void {
  app.get('/api/analytics/funnel', (_req, res) => {
    res.json(buildCampaignFunnelReport(db));
  });

  app.get('/api/analytics/weekly-report.xlsx', async (_req, res) => {
    const report = buildCampaignFunnelReport(db);
    const bytes = await buildWeeklyReportWorkbook(report);
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="lead-radar-weekly-${stamp}.xlsx"`);
    res.send(bytes);
  });

  app.get('/api/analytics/weekly-report.html', (_req, res) => {
    const report = buildCampaignFunnelReport(db);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderPrintableWeeklyReportHtml(report));
  });
}
