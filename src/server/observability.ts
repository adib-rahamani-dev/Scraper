import { existsSync, statSync, statfsSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Express } from 'express';
import { APP_VERSION } from '../shared/app-version.js';
import { getBridgeSnapshot } from './extension-bridge.js';
import { getCrawlerTelemetry } from './crawler.js';
import { evaluateCurrentLicense } from './license-guard.js';
import { buildRedactedDiagnosticBundle, getSourceHealthReport } from './source-health.js';
import type { RotatingJsonLogger } from './logger.js';

export type HealthLight = 'ok' | 'warn' | 'error';

export interface SystemHealthSnapshot {
  generatedAt: string;
  overall: HealthLight;
  server: {
    status: HealthLight;
    version: string;
    nodeVersion: string;
    platform: string;
    uptimeSeconds: number;
    memoryRssMb: number;
  };
  companion: {
    status: HealthLight;
    reachable: boolean;
    url: string;
    detail: string;
  };
  extension: {
    status: HealthLight;
    connected: boolean;
    version: string | null;
    transport: string;
  };
  sources: {
    status: HealthLight;
    healthy: number;
    degraded: number;
    broken: number;
    unknown: number;
  };
  license: {
    status: HealthLight;
    valid: boolean;
    plan: string;
    daysRemaining: number | null;
    expiringSoon: boolean;
    enforced: boolean;
  };
  disk: {
    status: HealthLight;
    dbSizeMb: number;
    freeMb: number | null;
    totalMb: number | null;
  };
  queue: {
    status: HealthLight;
    activeJobs: number;
    pendingJobs: number;
    byStatus: Record<string, number>;
  };
}

export async function collectSystemHealthSnapshot(deps: {
  db: DatabaseSync;
  dbPath: string;
  companionUrl?: string;
}): Promise<SystemHealthSnapshot> {
  const companionUrl = deps.companionUrl || process.env.COMPANION_URL || 'http://127.0.0.1:4311';
  let companionReachable = false;
  let companionDetail = 'سرویس همراه پیام‌رسان در دسترس نیست (اختیاری برای جمع‌آوری).';
  try {
    const res = await fetch(`${companionUrl.replace(/\/$/, '')}/api/health`, {
      signal: AbortSignal.timeout(800),
    });
    companionReachable = res.ok;
    companionDetail = res.ok ? 'همراه پیام‌رسان متصل و آماده است.' : `پاسخ HTTP ${res.status}`;
  } catch {
    companionReachable = false;
  }

  const bridge = getBridgeSnapshot();
  const sources = getSourceHealthReport();
  const license = evaluateCurrentLicense().snapshot;
  const crawler = getCrawlerTelemetry();

  const runRows = deps.db.prepare('SELECT status, COUNT(*) as count FROM runs GROUP BY status').all() as unknown as Array<{
    status: string;
    count: number;
  }>;
  const byStatus = Object.fromEntries(runRows.map((r) => [r.status, Number(r.count)]));

  let dbSizeMb = 0;
  try {
    if (existsSync(deps.dbPath)) {
      dbSizeMb = Math.round((statSync(deps.dbPath).size / (1024 * 1024)) * 100) / 100;
    }
  } catch { /* ignore */ }

  let freeMb: number | null = null;
  let totalMb: number | null = null;
  try {
    const fsInfo = statfsSync(dirname(deps.dbPath));
    freeMb = Math.round((fsInfo.bavail * fsInfo.bsize) / (1024 * 1024));
    totalMb = Math.round((fsInfo.blocks * fsInfo.bsize) / (1024 * 1024));
  } catch { /* ignore */ }

  const diskStatus: HealthLight = freeMb !== null && freeMb < 200 ? 'error' : freeMb !== null && freeMb < 1024 ? 'warn' : 'ok';
  const sourceStatus: HealthLight = sources.summary.broken > 0 ? 'error' : sources.summary.degraded > 0 ? 'warn' : 'ok';
  const licenseStatus: HealthLight = !license.valid && license.enforced ? 'error' : license.expiringSoon ? 'warn' : 'ok';
  const queueStatus: HealthLight = (byStatus.failed ?? 0) > 0 && crawler.activeJobsCount === 0 ? 'warn' : 'ok';
  const extensionStatus: HealthLight = bridge.connected ? 'ok' : 'warn';
  const companionStatus: HealthLight = companionReachable ? 'ok' : 'warn';

  const statuses: HealthLight[] = ['ok', companionStatus, extensionStatus, sourceStatus, licenseStatus, diskStatus, queueStatus];
  const overall: HealthLight = statuses.includes('error') ? 'error' : statuses.includes('warn') ? 'warn' : 'ok';

  return {
    generatedAt: new Date().toISOString(),
    overall,
    server: {
      status: 'ok',
      version: APP_VERSION,
      nodeVersion: process.version,
      platform: process.platform,
      uptimeSeconds: Math.round(process.uptime()),
      memoryRssMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10,
    },
    companion: {
      status: companionStatus,
      reachable: companionReachable,
      url: companionUrl,
      detail: companionDetail,
    },
    extension: {
      status: extensionStatus,
      connected: Boolean(bridge.connected),
      version: bridge.version || null,
      transport: bridge.transport,
    },
    sources: {
      status: sourceStatus,
      ...sources.summary,
    },
    license: {
      status: licenseStatus,
      valid: license.valid,
      plan: String(license.normalizedPlan || license.plan),
      daysRemaining: license.daysRemaining,
      expiringSoon: Boolean(license.expiringSoon),
      enforced: license.enforced,
    },
    disk: {
      status: diskStatus,
      dbSizeMb,
      freeMb,
      totalMb,
    },
    queue: {
      status: queueStatus,
      activeJobs: crawler.activeJobsCount,
      pendingJobs: crawler.pendingJobsCount,
      byStatus,
    },
  };
}

export function installObservabilityRoutes(
  app: Express,
  deps: { getDb: () => DatabaseSync; dbPath: string; logger: RotatingJsonLogger; companionUrl?: string },
): void {
  app.get('/api/observability/health', async (_req, res) => {
    const health = await collectSystemHealthSnapshot({
      db: deps.getDb(),
      dbPath: deps.dbPath,
      companionUrl: deps.companionUrl,
    });
    res.json(health);
  });

  app.get('/api/observability/logs', (req, res) => {
    const limit = Number(req.query.limit) || 100;
    res.json({ logs: deps.logger.readRecent(limit) });
  });

  app.get('/api/observability/support-bundle', async (_req, res) => {
    const diagnostics = buildRedactedDiagnosticBundle();
    const systemHealth = await collectSystemHealthSnapshot({
      db: deps.getDb(),
      dbPath: deps.dbPath,
      companionUrl: deps.companionUrl,
    });
    const recentLogs = deps.logger.readRecent(150);
    const bundle = {
      schema: 'lead-radar-support-bundle-v1',
      redacted: true,
      privacyNotice: 'این بسته هیچ شماره تماس، ایمیل، کلید امنیتی، نام مشتری یا متن پیام ندارد.',
      generatedAt: new Date().toISOString(),
      systemHealth,
      diagnostics,
      recentLogs,
    };
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="lead-radar-support-bundle-${stamp}-redacted.json"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(JSON.stringify(bundle, null, 2));
  });
}
