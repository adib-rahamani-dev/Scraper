import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Express } from 'express';
import { db } from './db.js';
import { ensureCrmSchema } from './crm-routes.js';

export interface BackgroundJobState {
  id: string;
  label: string;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  progress: number;
  total: number;
  message: string;
  startedAt: string;
  finishedAt: string | null;
}

const jobs = new Map<string, { state: BackgroundJobState; controller: AbortController }>();

export function ensurePerformanceIndexes(conn: DatabaseSync = db): void {
  ensureCrmSchema(conn);
  conn.exec(`
    CREATE INDEX IF NOT EXISTS idx_leads_score ON leads(score DESC);
    CREATE INDEX IF NOT EXISTS idx_leads_city ON leads(city);
    CREATE INDEX IF NOT EXISTS idx_leads_source ON leads(source);
    CREATE INDEX IF NOT EXISTS idx_leads_pipeline_stage ON leads(pipeline_stage);
    CREATE INDEX IF NOT EXISTS idx_leads_city_score ON leads(city, score DESC);
  `);
}

export function getMemoryGuardSnapshot(maxRssMb = 1024): {
  rssMb: number;
  heapUsedMb: number;
  maxRssMb: number;
  withinBudget: boolean;
  pressure: 'normal' | 'high' | 'critical';
} {
  const mem = process.memoryUsage();
  const rssMb = Math.round((mem.rss / (1024 * 1024)) * 10) / 10;
  const heapUsedMb = Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10;
  const ratio = rssMb / maxRssMb;
  return {
    rssMb,
    heapUsedMb,
    maxRssMb,
    withinBudget: rssMb <= maxRssMb,
    pressure: ratio >= 0.9 ? 'critical' : ratio >= 0.7 ? 'high' : 'normal',
  };
}

export function registerBackgroundJob(label: string, total = 100): { id: string; signal: AbortSignal; update: (progress: number, message?: string) => void; finish: (status: 'completed' | 'failed' | 'cancelled', message?: string) => void } {
  const id = `job-${randomUUID().slice(0, 8)}`;
  const controller = new AbortController();
  const state: BackgroundJobState = {
    id,
    label,
    status: 'running',
    progress: 0,
    total,
    message: 'در حال اجرا…',
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };
  jobs.set(id, { state, controller });
  return {
    id,
    signal: controller.signal,
    update: (progress, message) => {
      state.progress = Math.max(0, Math.min(total, progress));
      if (message) state.message = message;
    },
    finish: (status, message) => {
      state.status = status;
      state.finishedAt = new Date().toISOString();
      if (status === 'completed') state.progress = total;
      if (message) state.message = message;
    },
  };
}

export function cancelBackgroundJob(id: string): boolean {
  const entry = jobs.get(id);
  if (!entry || entry.state.status !== 'running') return false;
  entry.controller.abort();
  entry.state.status = 'cancelled';
  entry.state.finishedAt = new Date().toISOString();
  entry.state.message = 'توسط کاربر لغو شد.';
  return true;
}

export function installPerformanceRoutes(app: Express): void {
  ensurePerformanceIndexes(db);

  app.get('/api/performance/status', (_req, res) => {
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'leads'").all() as unknown as Array<{ name: string }>;
    res.json({
      memory: getMemoryGuardSnapshot(),
      uptimeSeconds: Math.round(process.uptime()),
      leadsIndexes: indexes.map((i) => i.name),
      jobs: [...jobs.values()].map((j) => j.state).slice(-25),
    });
  });

  app.post('/api/performance/jobs/:id/cancel', (req, res) => {
    const ok = cancelBackgroundJob(String(req.params.id));
    if (!ok) return res.status(404).json({ error: 'کار پس‌زمینه فعال یافت نشد.' });
    res.json({ ok: true });
  });
}
