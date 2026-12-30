import type { Express } from 'express';
import { db } from './db.js';
import { getBridgeSnapshot } from './extension-bridge.js';
import { getCrawlerTelemetry } from './crawler.js';
import { APP_VERSION } from '../shared/app-version.js';
import {
  ALL_SELECTOR_SOURCE_IDS,
  SOURCE_SELECTOR_REGISTRY,
  SELECTOR_REGISTRY_VERSION,
  isSelectorSourceId,
  redactDiagnosticText,
  type SelectorSourceId,
  type SelectorTier,
} from '../shared/selector-registry.js';

export type SourceHealthStatus = 'healthy' | 'degraded' | 'broken' | 'unknown';

export interface SourceHealthEntry {
  source: SelectorSourceId;
  label: string;
  kind: 'classifieds' | 'directory-html' | 'business-map' | 'business-directory';
  status: SourceHealthStatus;
  selectorVersion: string;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastErrorCode: string;
  lastErrorMessage: string;
  consecutiveFailures: number;
  totalSuccesses: number;
  totalFailures: number;
  lastSelectorTier: SelectorTier;
  lastItemsFound: number;
  updatedAt: string | null;
}

export interface SourceHealthReport {
  generatedAt: string;
  selectorRegistryVersion: string;
  summary: {
    healthy: number;
    degraded: number;
    broken: number;
    unknown: number;
  };
  brokenSources: SourceHealthEntry[];
  sources: SourceHealthEntry[];
}

db.exec(`
  CREATE TABLE IF NOT EXISTS source_health (
    source TEXT PRIMARY KEY,
    selector_version TEXT NOT NULL DEFAULT '',
    last_success_at TEXT,
    last_failure_at TEXT,
    last_error_code TEXT NOT NULL DEFAULT '',
    last_error_message TEXT NOT NULL DEFAULT '',
    consecutive_failures INTEGER NOT NULL DEFAULT 0,
    total_successes INTEGER NOT NULL DEFAULT 0,
    total_failures INTEGER NOT NULL DEFAULT 0,
    last_selector_tier TEXT NOT NULL DEFAULT 'none',
    last_items_found INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );
`);

function normalizeTier(raw: unknown): SelectorTier {
  if (raw === 'primary' || raw === 'fallback' || raw === 'none') return raw;
  return 'none';
}

function computeStatus(row: {
  consecutive_failures: number;
  total_successes: number;
  last_error_code: string;
}): SourceHealthStatus {
  if (row.consecutive_failures >= 3) return 'broken';
  if (row.consecutive_failures >= 2 && (row.last_error_code === 'selector-mismatch' || row.last_error_code === 'empty-parse')) {
    return 'broken';
  }
  if (row.consecutive_failures >= 1) return 'degraded';
  if (row.total_successes > 0) return 'healthy';
  return 'unknown';
}

export function recordSourceSuccess(
  source: string,
  details: { selectorVersion?: string; selectorTier?: SelectorTier; itemsFound?: number } = {},
): void {
  if (!isSelectorSourceId(source)) return;
  const now = new Date().toISOString();
  const version = redactDiagnosticText(details.selectorVersion || SELECTOR_REGISTRY_VERSION, 40) || SELECTOR_REGISTRY_VERSION;
  const tier = normalizeTier(details.selectorTier ?? 'primary');
  const itemsFound = Math.max(0, Math.min(100_000, Math.trunc(Number(details.itemsFound) || 0)));
  db.prepare(`
    INSERT INTO source_health (
      source, selector_version, last_success_at, last_failure_at, last_error_code,
      last_error_message, consecutive_failures, total_successes, total_failures,
      last_selector_tier, last_items_found, updated_at
    ) VALUES (?, ?, ?, NULL, '', '', 0, 1, 0, ?, ?, ?)
    ON CONFLICT(source) DO UPDATE SET
      selector_version = excluded.selector_version,
      last_success_at = excluded.last_success_at,
      last_error_code = '',
      last_error_message = '',
      consecutive_failures = 0,
      total_successes = source_health.total_successes + 1,
      last_selector_tier = excluded.last_selector_tier,
      last_items_found = excluded.last_items_found,
      updated_at = excluded.updated_at
  `).run(source, version, now, tier, itemsFound, now);
}

export function recordSourceFailure(
  source: string,
  error: unknown,
  code = 'runtime-error',
  selectorVersion = SELECTOR_REGISTRY_VERSION,
): void {
  if (!isSelectorSourceId(source)) return;
  const now = new Date().toISOString();
  const safeCode = redactDiagnosticText(code, 48).replace(/[^A-Za-z0-9_-]/g, '-').toLowerCase() || 'runtime-error';
  const rawMsg = error instanceof Error ? error.message : String(error ?? 'خطای نامشخص');
  const safeMsg = redactDiagnosticText(rawMsg, 280);
  const safeVersion = redactDiagnosticText(selectorVersion || SELECTOR_REGISTRY_VERSION, 40) || SELECTOR_REGISTRY_VERSION;
  db.prepare(`
    INSERT INTO source_health (
      source, selector_version, last_success_at, last_failure_at, last_error_code,
      last_error_message, consecutive_failures, total_successes, total_failures,
      last_selector_tier, last_items_found, updated_at
    ) VALUES (?, ?, NULL, ?, ?, ?, 1, 0, 1, 'none', 0, ?)
    ON CONFLICT(source) DO UPDATE SET
      selector_version = excluded.selector_version,
      last_failure_at = excluded.last_failure_at,
      last_error_code = excluded.last_error_code,
      last_error_message = excluded.last_error_message,
      consecutive_failures = source_health.consecutive_failures + 1,
      total_failures = source_health.total_failures + 1,
      last_selector_tier = 'none',
      updated_at = excluded.updated_at
  `).run(source, safeVersion, now, safeCode, safeMsg, now);
}

type SourceHealthRow = {
  source: string;
  selector_version: string;
  last_success_at: string | null;
  last_failure_at: string | null;
  last_error_code: string;
  last_error_message: string;
  consecutive_failures: number;
  total_successes: number;
  total_failures: number;
  last_selector_tier: string;
  last_items_found: number;
  updated_at: string;
};

export function getSourceHealthReport(): SourceHealthReport {
  const rows = db.prepare('SELECT * FROM source_health').all() as unknown as SourceHealthRow[];
  const byId = new Map<string, SourceHealthRow>(rows.map((r) => [r.source, r]));
  const summary = { healthy: 0, degraded: 0, broken: 0, unknown: 0 };
  const sources: SourceHealthEntry[] = ALL_SELECTOR_SOURCE_IDS.map((id) => {
    const spec = SOURCE_SELECTOR_REGISTRY[id];
    const row = byId.get(id);
    if (!row) {
      summary.unknown++;
      return {
        source: id,
        label: spec.label,
        kind: spec.kind,
        status: 'unknown',
        selectorVersion: spec.version,
        lastSuccessAt: null,
        lastFailureAt: null,
        lastErrorCode: '',
        lastErrorMessage: '',
        consecutiveFailures: 0,
        totalSuccesses: 0,
        totalFailures: 0,
        lastSelectorTier: 'none',
        lastItemsFound: 0,
        updatedAt: null,
      };
    }
    const status = computeStatus(row);
    summary[status]++;
    return {
      source: id,
      label: spec.label,
      kind: spec.kind,
      status,
      selectorVersion: row.selector_version || spec.version,
      lastSuccessAt: row.last_success_at,
      lastFailureAt: row.last_failure_at,
      lastErrorCode: row.last_error_code,
      lastErrorMessage: redactDiagnosticText(row.last_error_message, 280),
      consecutiveFailures: row.consecutive_failures,
      totalSuccesses: row.total_successes,
      totalFailures: row.total_failures,
      lastSelectorTier: normalizeTier(row.last_selector_tier),
      lastItemsFound: row.last_items_found,
      updatedAt: row.updated_at,
    };
  });
  return {
    generatedAt: new Date().toISOString(),
    selectorRegistryVersion: SELECTOR_REGISTRY_VERSION,
    summary,
    brokenSources: sources.filter((s) => s.status === 'broken'),
    sources,
  };
}

/**
 * Generates a strictly redacted diagnostic JSON bundle safe to share with support.
 * Contains zero phone numbers, zero emails, zero tokens, zero lead/customer contents.
 */
export function buildRedactedDiagnosticBundle() {
  const report = getSourceHealthReport();
  const bridge = getBridgeSnapshot();
  const crawler = getCrawlerTelemetry();
  const runCounts = db.prepare(`
    SELECT status, COUNT(*) as count FROM runs GROUP BY status
  `).all() as unknown as Array<{ status: string; count: number }>;
  const leadCountRow = db.prepare('SELECT COUNT(*) as total FROM leads').get() as unknown as { total: number } | undefined;
  const capturedCountRow = db.prepare('SELECT COUNT(*) as total FROM captured_ads').get() as unknown as { total: number } | undefined;
  return {
    schema: 'lead-radar-diagnostics-v1',
    redacted: true,
    privacyNotice: 'این گزارش هیچ شماره تماس، ایمیل، کلید امنیتی، نام مشتری یا متن آگهی ندارد و فقط برای عیب‌یابی فنی آماده شده است.',
    generatedAt: new Date().toISOString(),
    app: {
      version: APP_VERSION,
      selectorRegistryVersion: SELECTOR_REGISTRY_VERSION,
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      uptimeSeconds: Math.round(process.uptime()),
    },
    extensionBridge: {
      connected: Boolean(bridge.connected),
      transport: bridge.transport,
      extensionVersion: bridge.version ? redactDiagnosticText(bridge.version, 32) : null,
      lastHeartbeatAt: bridge.lastHeartbeatAt,
    },
    crawler: {
      activeJobsCount: crawler.activeJobsCount,
      pendingJobsCount: crawler.pendingJobsCount,
      trackedSourcesCount: Object.keys(crawler.sources).length,
    },
    totals: {
      leadsCount: Number(leadCountRow?.total ?? 0),
      capturedAdsCount: Number(capturedCountRow?.total ?? 0),
      runsByStatus: Object.fromEntries(runCounts.map((r) => [r.status, Number(r.count)])),
    },
    sourceHealth: report,
  };
}

export function installSourceHealthRoutes(app: Express): void {
  app.get('/api/sources/health', (_req, res) => {
    res.json(getSourceHealthReport());
  });

  app.post('/api/sources/health/report', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const source = body.source;
    if (!isSelectorSourceId(source)) {
      return res.status(400).json({ error: 'شناسهٔ منبع معتبر نیست.' });
    }
    const ok = Boolean(body.ok);
    const selectorVersion = typeof body.selectorVersion === 'string' ? body.selectorVersion : SELECTOR_REGISTRY_VERSION;
    if (ok) {
      recordSourceSuccess(source, {
        selectorVersion,
        selectorTier: normalizeTier(body.selectorTier ?? 'primary'),
        itemsFound: typeof body.itemsFound === 'number' ? body.itemsFound : 0,
      });
    } else {
      const code = typeof body.errorCode === 'string' ? body.errorCode : 'runtime-error';
      const message = typeof body.errorMessage === 'string' ? body.errorMessage : 'خطای استخراج صفحه';
      recordSourceFailure(source, message, code, selectorVersion);
    }
    return res.json({ ok: true, report: getSourceHealthReport() });
  });

  app.get('/api/diagnostics/export', (_req, res) => {
    const bundle = buildRedactedDiagnosticBundle();
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="lead-radar-diagnostics-${stamp}-redacted.json"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(JSON.stringify(bundle, null, 2));
  });
}
