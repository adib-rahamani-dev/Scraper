import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BuiltInSourceId, Campaign, Lead, Project, RateLimitConfig, Run, SourceId } from '../shared/types.js';
import { initializeCaptureData } from '../shared/capture-data.js';
import { initializeHistory } from '../shared/history.js';
import { dashboardMetrics } from './dashboard-metrics.js';

export const databasePath = resolve(process.env.DATABASE_PATH ?? './data/lead-radar.db');
mkdirSync(dirname(databasePath), { recursive: true });

export let db = new DatabaseSync(databasePath);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

export function reopenDatabase(): DatabaseSync {
  db = new DatabaseSync(databasePath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  return db;
}

db.exec(`
  CREATE TABLE IF NOT EXISTS campaigns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topic TEXT NOT NULL,
    city TEXT NOT NULL DEFAULT '',
    region TEXT NOT NULL DEFAULT '',
    sources TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    target_url TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'auto',
    city TEXT NOT NULL DEFAULT '',
    keywords TEXT NOT NULL DEFAULT '[]',
    max_pages INTEGER NOT NULL DEFAULT 25,
    delay_ms INTEGER NOT NULL DEFAULT 1500,
    status TEXT NOT NULL DEFAULT 'ready',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'queued',
    pages_scanned INTEGER NOT NULL DEFAULT 0,
    leads_found INTEGER NOT NULL DEFAULT 0,
    duplicates_skipped INTEGER NOT NULL DEFAULT 0,
    blocked_pages INTEGER NOT NULL DEFAULT 0,
    progress INTEGER NOT NULL DEFAULT 0,
    message TEXT NOT NULL DEFAULT 'در صف اجرا',
    started_at TEXT,
    finished_at TEXT
  );

  CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    run_id INTEGER REFERENCES runs(id) ON DELETE SET NULL,
    source TEXT NOT NULL,
    title TEXT NOT NULL,
    phone TEXT NOT NULL,
    city TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL,
    score INTEGER NOT NULL DEFAULT 50,
    status TEXT NOT NULL DEFAULT 'new',
    is_business INTEGER NOT NULL DEFAULT 0,
    discovered_at TEXT NOT NULL,
    UNIQUE(project_id, phone)
  );

  CREATE INDEX IF NOT EXISTS idx_leads_project ON leads(project_id);
  CREATE INDEX IF NOT EXISTS idx_leads_created ON leads(discovered_at DESC);
  CREATE INDEX IF NOT EXISTS idx_runs_project ON runs(project_id);

  CREATE TABLE IF NOT EXISTS captured_ads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL CHECK(source IN ('divar', 'sheypoor')),
    title TEXT NOT NULL,
    url TEXT NOT NULL UNIQUE,
    topic TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    region TEXT NOT NULL DEFAULT '',
    price TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    phone TEXT,
    contact_basis TEXT NOT NULL DEFAULT '',
    contact_source TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new', 'reviewing', 'contacted', 'done')),
    saved_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_captured_ads_saved ON captured_ads(saved_at DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_captured_ads_phone ON captured_ads(phone) WHERE phone IS NOT NULL;

  CREATE TABLE IF NOT EXISTS extension_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

initializeCaptureData(db, 'captured_ads');
initializeHistory(db, 'runs');
const leadColumns = db.prepare('PRAGMA table_info(leads)').all() as unknown as Array<{ name: string }>;
if (!leadColumns.some((column) => column.name === 'note')) {
  db.exec("ALTER TABLE leads ADD COLUMN note TEXT NOT NULL DEFAULT '';");
}
if (!leadColumns.some((column) => column.name === 'is_demo')) {
  db.exec('ALTER TABLE leads ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0;');
}
const projectColumns = db.prepare('PRAGMA table_info(projects)').all() as unknown as Array<{ name: string }>;
if (!projectColumns.some((column) => column.name === 'campaign_id')) {
  db.exec('ALTER TABLE projects ADD COLUMN campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL;');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_projects_campaign ON projects(campaign_id);');

// Keep the most useful existing record for each phone, then enforce uniqueness
// across all projects and campaigns (not just within one project).
db.exec(`
  DELETE FROM leads WHERE id IN (
    SELECT id FROM (
      SELECT id, ROW_NUMBER() OVER (
        PARTITION BY phone ORDER BY
          CASE status WHEN 'contacted' THEN 0 WHEN 'qualified' THEN 1 WHEN 'new' THEN 2 ELSE 3 END,
          score DESC, discovered_at DESC, id DESC
      ) AS row_number FROM leads
    ) WHERE row_number > 1
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_phone_unique ON leads(phone);
  UPDATE runs SET status = 'skipped', progress = 100,
    message = 'این منبع برای شماره‌های محافظت‌شده نیازمند دسترسی رسمی است؛ بررسی دستی در سایت اصلی'
  WHERE status = 'failed' AND pages_scanned = 0 AND leads_found = 0
    AND project_id IN (SELECT id FROM projects WHERE source IN ('divar', 'sheypoor'));
`);

// SQLite commits and its WAL are local and durable; no remote snapshot exists.
export async function refreshDatabase():Promise<void> {}
export async function persistDatabase():Promise<void> {}

type ProjectRow = {
  id: number;
  campaign_id: number | null;
  name: string;
  target_url: string;
  source: SourceId;
  city: string;
  keywords: string;
  max_pages: number;
  delay_ms: number;
  status: Project['status'];
  created_at: string;
  updated_at: string;
};

type LeadRow = {
  id: number;
  project_id: number;
  source: string;
  title: string;
  phone: string;
  city: string;
  category: string;
  url: string;
  score: number;
  status: Lead['status'];
  is_business: number;
  discovered_at: string;
  note?: string;
  is_demo?: number;
};

type RunRow = {
  id: number;
  project_id: number;
  project_name: string;
  status: Run['status'];
  pages_scanned: number;
  leads_found: number;
  duplicates_skipped: number;
  blocked_pages: number;
  progress: number;
  message: string;
  started_at: string | null;
  finished_at: string | null;
};

type CampaignRow = {
  id: number;
  topic: string;
  city: string;
  region: string;
  sources: string;
  project_count: number;
  active_runs: number;
  queued_runs: number;
  completed_runs: number;
  failed_runs: number;
  progress: number;
  leads_found: number;
  created_at: string;
};

export function maskPhone(phone: string): string {
  if (phone.length < 7) return phone;
  return `${phone.slice(0, 4)}•••${phone.slice(-4)}`;
}

function mapProject(row: ProjectRow): Project {
  let keywords: string[] = [];
  try {
    keywords = JSON.parse(row.keywords) as string[];
  } catch {
    keywords = [];
  }
  return {
    id: row.id,
    campaignId: row.campaign_id ?? null,
    name: row.name,
    targetUrl: row.target_url,
    source: row.source,
    city: row.city,
    keywords,
    maxPages: row.max_pages,
    delayMs: row.delay_ms,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapLead(row: LeadRow): Lead {
  return {
    id: row.id,
    projectId: row.project_id,
    source: row.source,
    title: row.title,
    phone: row.phone,
    phoneMasked: maskPhone(row.phone),
    city: row.city,
    category: row.category,
    url: row.url,
    score: row.score,
    status: row.status,
    isBusiness: Boolean(row.is_business),
    discoveredAt: row.discovered_at,
    note: row.note ?? '',
    isDemo: Boolean(row.is_demo),
  };
}

function mapRun(row: RunRow): Run {
  return {
    id: row.id,
    projectId: row.project_id,
    projectName: row.project_name,
    status: row.status,
    pagesScanned: row.pages_scanned,
    leadsFound: row.leads_found,
    duplicatesSkipped: row.duplicates_skipped,
    blockedPages: row.blocked_pages,
    progress: row.progress,
    message: row.message,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

function mapCampaign(row: CampaignRow): Campaign {
  let sources: BuiltInSourceId[] = [];
  try { sources = JSON.parse(row.sources) as BuiltInSourceId[]; } catch { sources = []; }
  const status: Campaign['status'] = row.active_runs > 0
    ? (row.queued_runs === row.active_runs ? 'queued' : 'running')
    : row.failed_runs > 0 && row.completed_runs > 0 ? 'partial'
      : row.failed_runs > 0 ? 'failed' : 'completed';
  return {
    id: row.id,
    topic: row.topic,
    city: row.city,
    region: row.region,
    sources,
    projectCount: row.project_count,
    runningRuns: row.active_runs,
    completedRuns: row.completed_runs,
    failedRuns: row.failed_runs,
    progress: Math.round(row.progress ?? 0),
    leadsFound: row.leads_found,
    status,
    createdAt: row.created_at,
  };
}

import { parseClampedInt } from '../shared/security.js';

const campaignSelect = `
  SELECT campaigns.*,
    (SELECT COUNT(*) FROM projects WHERE projects.campaign_id = campaigns.id) AS project_count,
    (SELECT COUNT(*) FROM runs JOIN projects ON projects.id = runs.project_id WHERE projects.campaign_id = campaigns.id AND runs.history_batch = '' AND runs.status IN ('queued','running')) AS active_runs,
    (SELECT COUNT(*) FROM runs JOIN projects ON projects.id = runs.project_id WHERE projects.campaign_id = campaigns.id AND runs.history_batch = '' AND runs.status = 'queued') AS queued_runs,
    (SELECT COUNT(*) FROM runs JOIN projects ON projects.id = runs.project_id WHERE projects.campaign_id = campaigns.id AND runs.history_batch = '' AND runs.status IN ('completed','skipped')) AS completed_runs,
    (SELECT COUNT(*) FROM runs JOIN projects ON projects.id = runs.project_id WHERE projects.campaign_id = campaigns.id AND runs.history_batch = '' AND runs.status IN ('failed','cancelled')) AS failed_runs,
    COALESCE((SELECT AVG(runs.progress) FROM runs JOIN projects ON projects.id = runs.project_id WHERE projects.campaign_id = campaigns.id AND runs.history_batch = ''), 0) AS progress,
    COALESCE((SELECT COUNT(DISTINCT leads.phone) FROM leads JOIN projects ON projects.id = leads.project_id WHERE projects.campaign_id = campaigns.id), 0) AS leads_found
  FROM campaigns`;

export function createCampaign(input: { topic: string; city: string; region?: string; sources: BuiltInSourceId[] }): Campaign {
  const result = db.prepare('INSERT INTO campaigns (topic, city, region, sources, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(input.topic, input.city, input.region ?? '', JSON.stringify(input.sources), new Date().toISOString());
  return getCampaign(Number(result.lastInsertRowid))!;
}

export function getCampaign(id: number): Campaign | null {
  const row = db.prepare(`${campaignSelect} WHERE campaigns.id = ?`).get(id) as unknown as CampaignRow | undefined;
  return row ? mapCampaign(row) : null;
}

export function listCampaigns(): Campaign[] {
  return (db.prepare(`${campaignSelect} ORDER BY campaigns.id DESC`).all() as unknown as CampaignRow[]).map(mapCampaign);
}

export function listProjects(): Project[] {
  return (db.prepare('SELECT * FROM projects ORDER BY created_at DESC').all() as unknown as ProjectRow[]).map(mapProject);
}

export function getProject(id: number): Project | null {
  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as unknown as ProjectRow | undefined;
  return row ? mapProject(row) : null;
}

export function createProject(input: Omit<Project, 'id' | 'campaignId' | 'status' | 'createdAt' | 'updatedAt'> & { campaignId?: number | null }): Project {
  const now = new Date().toISOString();
  const result = db.prepare(`
    INSERT INTO projects (campaign_id, name, target_url, source, city, keywords, max_pages, delay_ms, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?)
  `).run(input.campaignId ?? null, input.name, input.targetUrl, input.source, input.city, JSON.stringify(input.keywords), input.maxPages, input.delayMs, now, now);
  return getProject(Number(result.lastInsertRowid))!;
}

export function createRun(projectId: number): Run {
  const result = db.prepare('INSERT INTO runs (project_id) VALUES (?)').run(projectId);
  return getRun(Number(result.lastInsertRowid))!;
}

export function getRun(id: number): Run | null {
  const row = db.prepare(`
    SELECT runs.*, projects.name AS project_name
    FROM runs JOIN projects ON projects.id = runs.project_id
    WHERE runs.id = ?
  `).get(id) as unknown as RunRow | undefined;
  return row ? mapRun(row) : null;
}

export function listRuns(limit = 30): Run[] {
  return (db.prepare(`
    SELECT runs.*, projects.name AS project_name
    FROM runs JOIN projects ON projects.id = runs.project_id
    WHERE runs.history_batch = ''
    ORDER BY runs.id DESC LIMIT ?
  `).all(limit) as unknown as RunRow[]).map(mapRun);
}

export function updateRun(id: number, fields: Partial<Pick<Run, 'status' | 'pagesScanned' | 'leadsFound' | 'duplicatesSkipped' | 'blockedPages' | 'progress' | 'message' | 'startedAt' | 'finishedAt'>>): void {
  const mapping: Record<string, string> = {
    status: 'status', pagesScanned: 'pages_scanned', leadsFound: 'leads_found',
    duplicatesSkipped: 'duplicates_skipped', blockedPages: 'blocked_pages',
    progress: 'progress', message: 'message', startedAt: 'started_at', finishedAt: 'finished_at',
  };
  const entries = Object.entries(fields).filter(([, value]) => value !== undefined);
  if (!entries.length) return;
  const assignments = entries.map(([key]) => `${mapping[key]} = ?`).join(', ');
  db.prepare(`UPDATE runs SET ${assignments} WHERE id = ?`).run(...entries.map(([, value]) => value), id);
}

export function setProjectStatus(id: number, status: Project['status']): void {
  db.prepare('UPDATE projects SET status = ?, updated_at = ? WHERE id = ?').run(status, new Date().toISOString(), id);
}

export type NewLead = Omit<Lead, 'id' | 'phoneMasked' | 'status' | 'discoveredAt'> & { runId: number };

export function insertLead(input: NewLead): boolean {
  const result = db.prepare(`
    INSERT OR IGNORE INTO leads
      (project_id, run_id, source, title, phone, city, category, url, score, status, is_business, note, is_demo, discovered_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?)
  `).run(
    input.projectId,
    input.runId,
    input.source,
    input.title,
    input.phone,
    input.city,
    input.category,
    input.url,
    input.score,
    input.isBusiness ? 1 : 0,
    String(input.note ?? '').slice(0, 2000),
    input.isDemo ? 1 : 0,
    new Date().toISOString(),
  );
  return result.changes > 0;
}

export function listLeads(filters: { projectId?: number; campaignId?: number; search?: string; status?: string; excludeDemo?: boolean; limit?: number } = {}): Lead[] {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (filters.excludeDemo) { where.push('COALESCE(is_demo, 0) = 0'); }
  if (filters.projectId) { where.push('project_id = ?'); params.push(filters.projectId); }
  if (filters.campaignId) { where.push('project_id IN (SELECT id FROM projects WHERE campaign_id = ?)'); params.push(filters.campaignId); }
  if (filters.status) { where.push('status = ?'); params.push(filters.status); }
  if (filters.search) {
    const normalized = filters.search
      .replace(/[۰-۹]/g, c => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
      .replace(/[٠-٩]/g, c => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)))
      .replace(/[يى]/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/[\u200c\u200d]/g, ' ')
      .replace(/[\\%_]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
    if (normalized) {
      where.push('(title LIKE ? OR phone LIKE ? OR city LIKE ? OR category LIKE ? OR note LIKE ?)');
      const term = `%${normalized}%`;
      params.push(term, term, term, term, term);
    }
  }
  const sql = `SELECT * FROM leads ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY discovered_at DESC LIMIT ?`;
  params.push(parseClampedInt(filters.limit, 200, 1, 100_000));
  return (db.prepare(sql).all(...params) as unknown as LeadRow[]).map(mapLead);
}

export function updateLeadStatus(id: number, status: Lead['status'], note?: string): boolean {
  if (note !== undefined) {
    const cleanNote = String(note).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, 2000);
    return db.prepare('UPDATE leads SET status = ?, note = ? WHERE id = ?').run(status, cleanNote, id).changes > 0;
  }
  return db.prepare('UPDATE leads SET status = ? WHERE id = ?').run(status, id).changes > 0;
}

export function updateLeadNote(id: number, note: string): boolean {
  const cleanNote = String(note).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, 2000);
  return db.prepare('UPDATE leads SET note = ? WHERE id = ?').run(cleanNote, id).changes > 0;
}

export function bulkUpdateLeadsStatus(ids: number[], status: Lead['status']): number {
  const validIds = [...new Set(ids.filter(id => Number.isSafeInteger(id) && id > 0))];
  if (!validIds.length) return 0;
  let total = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (let i = 0; i < validIds.length; i += 500) {
      const chunk = validIds.slice(i, i + 500);
      const placeholders = chunk.map(() => '?').join(',');
      total += Number(db.prepare(`UPDATE leads SET status = ? WHERE id IN (${placeholders})`).run(status, ...chunk).changes);
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return total;
}

export function deleteLeadsByIds(ids: number[]): number {
  const validIds = [...new Set(ids.filter(id => Number.isSafeInteger(id) && id > 0))];
  if (!validIds.length) return 0;
  let total = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (let i = 0; i < validIds.length; i += 500) {
      const chunk = validIds.slice(i, i + 500);
      const placeholders = chunk.map(() => '?').join(',');
      total += Number(db.prepare(`DELETE FROM leads WHERE id IN (${placeholders})`).run(...chunk).changes);
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return total;
}

export function dashboard() {
  return { ...dashboardMetrics(db), recentLeads: listLeads({ limit: 7 }), recentRuns: listRuns(6) };
}

export const DEFAULT_RATE_LIMITS: RateLimitConfig = {
  crawlDelayMs: 15_000,
  crawlJitterMs: 2_000,
  maxConcurrency: 1,
  maxPagesPerJob: 25,
  browserIntervalMs: 30_000,
  hourlyBrowserLimit: 20,
  maxBrowserAds: 20,
  adaptiveBackoff: true,
  maxLoginAttempts: 5,
  lockoutMinutes: 5,
  perSourceLimits: {},
};

const KNOWN_RATE_SOURCES = new Set(['divar', 'sheypoor', 'google-maps', 'neshan', 'balad', 'avval', 'iran-tejarat', 'niyazban']);
const PUBLIC_HTML_RATE_SOURCES = new Set(['iran-tejarat', 'niyazban']);

function sanitizePerSourceLimits(raw: unknown): RateLimitConfig['perSourceLimits'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: NonNullable<RateLimitConfig['perSourceLimits']> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!KNOWN_RATE_SOURCES.has(key) || !value || typeof value !== 'object' || Array.isArray(value)) continue;
    const item = value as Record<string, unknown>;
    const entry: { intervalMs?: number; hourlyLimit?: number; maxAds?: number } = {};
    const isPublicHtml = PUBLIC_HTML_RATE_SOURCES.has(key);
    const minInterval = isPublicHtml ? 15_000 : 30_000;
    if (item.intervalMs !== undefined && item.intervalMs !== null && item.intervalMs !== '') {
      const n = Number(item.intervalMs);
      if (Number.isFinite(n)) entry.intervalMs = Math.max(minInterval, Math.min(60_000, Math.round(n)));
    }
    if (item.hourlyLimit !== undefined && item.hourlyLimit !== null && item.hourlyLimit !== '') {
      const n = Number(item.hourlyLimit);
      if (Number.isFinite(n)) entry.hourlyLimit = Math.max(5, Math.min(20, Math.round(n)));
    }
    if (item.maxAds !== undefined && item.maxAds !== null && item.maxAds !== '') {
      const n = Number(item.maxAds);
      if (Number.isFinite(n)) entry.maxAds = Math.max(1, Math.min(20, Math.round(n)));
    }
    if (Object.keys(entry).length) result[key] = entry;
  }
  return result;
}

export function getRateLimitConfig(): RateLimitConfig {
  try {
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get('rate_limits') as { value: string } | undefined;
    if (!row) return { ...DEFAULT_RATE_LIMITS, perSourceLimits: {} };
    const parsed = JSON.parse(row.value) as Partial<RateLimitConfig>;
    return {
      crawlDelayMs: Math.max(15_000, Math.min(60_000, Number(parsed.crawlDelayMs) || DEFAULT_RATE_LIMITS.crawlDelayMs)),
      crawlJitterMs: Math.max(0, Math.min(15_000, Number(parsed.crawlJitterMs ?? DEFAULT_RATE_LIMITS.crawlJitterMs))),
      maxConcurrency: Math.max(1, Math.min(2, Number(parsed.maxConcurrency) || DEFAULT_RATE_LIMITS.maxConcurrency)),
      maxPagesPerJob: Math.max(5, Math.min(50, Number(parsed.maxPagesPerJob) || DEFAULT_RATE_LIMITS.maxPagesPerJob)),
      browserIntervalMs: Math.max(30_000, Math.min(60_000, Number(parsed.browserIntervalMs) || DEFAULT_RATE_LIMITS.browserIntervalMs)),
      hourlyBrowserLimit: Math.max(5, Math.min(20, Number(parsed.hourlyBrowserLimit) || DEFAULT_RATE_LIMITS.hourlyBrowserLimit)),
      maxBrowserAds: Math.max(1, Math.min(20, Number(parsed.maxBrowserAds) || DEFAULT_RATE_LIMITS.maxBrowserAds)),
      adaptiveBackoff: parsed.adaptiveBackoff === undefined ? DEFAULT_RATE_LIMITS.adaptiveBackoff : Boolean(parsed.adaptiveBackoff),
      maxLoginAttempts: Math.max(3, Math.min(20, Number(parsed.maxLoginAttempts) || DEFAULT_RATE_LIMITS.maxLoginAttempts)),
      lockoutMinutes: Math.max(1, Math.min(30, Number(parsed.lockoutMinutes) || DEFAULT_RATE_LIMITS.lockoutMinutes)),
      perSourceLimits: sanitizePerSourceLimits(parsed.perSourceLimits),
    };
  } catch {
    return { ...DEFAULT_RATE_LIMITS, perSourceLimits: {} };
  }
}

export function saveRateLimitConfig(updates: Partial<RateLimitConfig>): RateLimitConfig {
  const current = getRateLimitConfig();
  const merged: RateLimitConfig = {
    crawlDelayMs: Math.max(15_000, Math.min(60_000, Number(updates.crawlDelayMs ?? current.crawlDelayMs))),
    crawlJitterMs: Math.max(0, Math.min(15_000, Number(updates.crawlJitterMs ?? current.crawlJitterMs))),
    maxConcurrency: Math.max(1, Math.min(2, Number(updates.maxConcurrency ?? current.maxConcurrency))),
    maxPagesPerJob: Math.max(5, Math.min(50, Number(updates.maxPagesPerJob ?? current.maxPagesPerJob))),
    browserIntervalMs: Math.max(30_000, Math.min(60_000, Number(updates.browserIntervalMs ?? current.browserIntervalMs))),
    hourlyBrowserLimit: Math.max(5, Math.min(20, Number(updates.hourlyBrowserLimit ?? current.hourlyBrowserLimit))),
    maxBrowserAds: Math.max(1, Math.min(20, Number(updates.maxBrowserAds ?? current.maxBrowserAds))),
    adaptiveBackoff: updates.adaptiveBackoff === undefined ? current.adaptiveBackoff : Boolean(updates.adaptiveBackoff),
    maxLoginAttempts: Math.max(3, Math.min(20, Number(updates.maxLoginAttempts ?? current.maxLoginAttempts))),
    lockoutMinutes: Math.max(1, Math.min(30, Number(updates.lockoutMinutes ?? current.lockoutMinutes))),
    perSourceLimits: updates.perSourceLimits !== undefined ? sanitizePerSourceLimits(updates.perSourceLimits) : (current.perSourceLimits ?? {}),
  };
  db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run('rate_limits', JSON.stringify(merged));
  return merged;
}

export function getGooglePlacesApiKey(): string {
  try {
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get('google_places_api_key') as { value: string } | undefined;
    return row?.value?.trim() || '';
  } catch {
    return '';
  }
}

export function saveGooglePlacesApiKey(apiKey: string): { configured: boolean; hint: string } {
  const clean = String(apiKey ?? '').trim();
  if (!clean) {
    db.prepare('DELETE FROM app_settings WHERE key = ?').run('google_places_api_key');
    return { configured: false, hint: '' };
  }
  if (clean.length < 20 || clean.length > 200 || /\s/.test(clean)) {
    throw new Error('فرمت کلید Google Places API معتبر نیست.');
  }
  db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run('google_places_api_key', clean);
  return { configured: true, hint: `${clean.slice(0, 6)}•••${clean.slice(-4)}` };
}

export function googlePlacesStatus(): { configured: boolean; hint: string } {
  const key = getGooglePlacesApiKey();
  return { configured: Boolean(key), hint: key ? `${key.slice(0, 6)}•••${key.slice(-4)}` : '' };
}
