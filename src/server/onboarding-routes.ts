import type express from 'express';
import { buildDemoLeads, type OnboardingGoal } from '../shared/demo-dataset.js';
import { createProject, createRun, db, insertLead, persistDatabase, updateRun } from './db.js';

const ONBOARDING_SETTING_KEY = 'onboarding_state_v1';

export type OnboardingState = {
  completed: boolean;
  city: string;
  category: string;
  goal: OnboardingGoal;
  demoModeActive: boolean;
  firstMessageApproved: boolean;
  updatedAt: string | null;
};

const DEFAULT_STATE: OnboardingState = {
  completed: false,
  city: 'تهران',
  category: 'فروشگاه و خدمات تجاری',
  goal: 'find-customers',
  demoModeActive: false,
  firstMessageApproved: false,
  updatedAt: null,
};

export function getOnboardingState(): OnboardingState {
  const demoCountRow = db.prepare('SELECT COUNT(*) AS n FROM leads WHERE is_demo = 1').get() as { n: number } | undefined;
  const demoActive = Number(demoCountRow?.n ?? 0) > 0;
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(ONBOARDING_SETTING_KEY) as
    | { value: string }
    | undefined;
  if (row?.value) {
    try {
      const parsed = JSON.parse(row.value) as Partial<OnboardingState>;
      const goal: OnboardingGoal =
        parsed.goal === 'find-suppliers' || parsed.goal === 'competitor-watch' ? parsed.goal : 'find-customers';
      return {
        completed: Boolean(parsed.completed),
        city: String(parsed.city || DEFAULT_STATE.city).slice(0, 80),
        category: String(parsed.category || DEFAULT_STATE.category).slice(0, 80),
        goal,
        demoModeActive: demoActive,
        firstMessageApproved: Boolean(parsed.firstMessageApproved),
        updatedAt: parsed.updatedAt ? String(parsed.updatedAt) : null,
      };
    } catch { /* ignore */ }
  }
  return { ...DEFAULT_STATE, demoModeActive: demoActive };
}

export function saveOnboardingState(patch: Partial<OnboardingState>): OnboardingState {
  const current = getOnboardingState();
  const goal: OnboardingGoal =
    patch.goal === 'find-suppliers' || patch.goal === 'competitor-watch' || patch.goal === 'find-customers'
      ? patch.goal
      : current.goal;
  const next: OnboardingState = {
    completed: patch.completed !== undefined ? Boolean(patch.completed) : current.completed,
    city: String(patch.city ?? current.city).trim().slice(0, 80) || DEFAULT_STATE.city,
    category: String(patch.category ?? current.category).trim().slice(0, 80) || DEFAULT_STATE.category,
    goal,
    demoModeActive: current.demoModeActive,
    firstMessageApproved: patch.firstMessageApproved !== undefined ? Boolean(patch.firstMessageApproved) : current.firstMessageApproved,
    updatedAt: new Date().toISOString(),
  };
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(ONBOARDING_SETTING_KEY, JSON.stringify(next));
  return next;
}

export function seedDemoLeads(city: string, category: string, goal: OnboardingGoal): { inserted: number; totalDemo: number } {
  const safeCity = city.trim() || 'تهران';
  const safeCategory = category.trim() || 'خدمات تجاری';
  const items = buildDemoLeads(safeCity, safeCategory, goal);

  const project = createProject({
    name: `[نمونه دمو] ${safeCategory} · ${safeCity}`,
    targetUrl: 'https://demo.leadradar.local/',
    source: 'manual',
    city: safeCity,
    keywords: [safeCategory],
    maxPages: 1,
    delayMs: 15_000,
  });
  const run = createRun(project.id);
  let inserted = 0;
  for (const item of items) {
    const ok = insertLead({
      projectId: project.id,
      runId: run.id,
      source: item.source,
      title: item.title,
      phone: item.phone,
      city: item.city,
      category: item.category,
      url: item.url,
      score: item.score,
      isBusiness: true,
      note: item.note,
      isDemo: true,
    });
    if (ok) inserted++;
  }
  updateRun(run.id, {
    status: 'completed',
    progress: 100,
    pagesScanned: 1,
    leadsFound: inserted,
    finishedAt: new Date().toISOString(),
    message: '۱۰ سرنخ نمونه (غیرواقعی) برای آزمایش سریع بارگذاری شد.',
  });
  saveOnboardingState({ city: safeCity, category: safeCategory, goal, demoModeActive: true });
  const totalRow = db.prepare('SELECT COUNT(*) AS n FROM leads WHERE is_demo = 1').get() as { n: number };
  return { inserted, totalDemo: Number(totalRow.n ?? 0) };
}

export function clearDemoLeads(): { deletedLeads: number; deletedProjects: number } {
  const leadsRes = db.prepare('DELETE FROM leads WHERE is_demo = 1').run();
  const projectsRes = db.prepare("DELETE FROM projects WHERE name LIKE '[نمونه دمو]%'").run();
  saveOnboardingState({ demoModeActive: false });
  return {
    deletedLeads: Number(leadsRes.changes ?? 0),
    deletedProjects: Number(projectsRes.changes ?? 0),
  };
}

export function installOnboardingRoutes(app: express.Express): void {
  app.get('/api/onboarding/state', (_req, res) => {
    res.json(getOnboardingState());
  });

  app.post('/api/onboarding/state', async (req, res) => {
    try {
      const next = saveOnboardingState(req.body ?? {});
      await persistDatabase();
      res.json(next);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ذخیره تنظیمات شروع سریع انجام نشد.' });
    }
  });

  app.post('/api/onboarding/seed-demo', async (req, res) => {
    try {
      const city = String(req.body?.city ?? 'تهران');
      const category = String(req.body?.category ?? 'خدمات تجاری');
      const rawGoal = String(req.body?.goal ?? 'find-customers');
      const goal: OnboardingGoal =
        rawGoal === 'find-suppliers' || rawGoal === 'competitor-watch' ? rawGoal : 'find-customers';
      const result = seedDemoLeads(city, category, goal);
      await persistDatabase();
      res.status(201).json({ ok: true, ...result, state: getOnboardingState() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'بارگذاری داده نمونه انجام نشد.' });
    }
  });

  app.post('/api/onboarding/clear-demo', async (_req, res) => {
    try {
      const result = clearDemoLeads();
      await persistDatabase();
      res.json({ ok: true, ...result, state: getOnboardingState() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'پاک‌سازی داده نمونه انجام نشد.' });
    }
  });
}
