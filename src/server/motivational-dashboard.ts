import type { Express } from 'express';
import { db } from './db.js';
import { ensureCrmSchema } from './crm-routes.js';

export interface DashboardGoals {
  dailyLeadsGoal: number;
  dailyContactedGoal: number;
  weeklyWonGoal: number;
}

const GOALS_KEY = 'motivational_goals_v1';

function readGoals(): DashboardGoals {
  const fallback: DashboardGoals = { dailyLeadsGoal: 15, dailyContactedGoal: 10, weeklyWonGoal: 3 };
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(GOALS_KEY) as { value: string } | undefined;
  if (!row) return fallback;
  try {
    return { ...fallback, ...(JSON.parse(row.value) as Partial<DashboardGoals>) };
  } catch {
    return fallback;
  }
}

function dayIso(offsetDays: number, now = new Date()): string {
  const d = new Date(now.getTime() + offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export function buildMotivationalDashboard(now = new Date()) {
  ensureCrmSchema(db);
  const goals = readGoals();
  const today = dayIso(0, now);
  const yesterday = dayIso(-1, now);
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString();

  const countLeads = (prefix: string) =>
    Number((db.prepare("SELECT COUNT(*) AS n FROM leads WHERE is_demo = 0 AND substr(discovered_at, 1, 10) = ?").get(prefix) as { n: number }).n);
  const countStage = (stage: string, since: string) =>
    Number((db.prepare("SELECT COUNT(*) AS n FROM leads WHERE is_demo = 0 AND pipeline_stage = ? AND crm_updated_at >= ?").get(stage, since) as { n: number }).n);

  const todayLeads = countLeads(today);
  const yesterdayLeads = countLeads(yesterday);
  const weekLeads = Number((db.prepare('SELECT COUNT(*) AS n FROM leads WHERE is_demo = 0 AND discovered_at >= ?').get(weekAgo) as { n: number }).n);
  const todayContacted = countStage('contacted', `${today}T00:00:00.000Z`) + countStage('replied', `${today}T00:00:00.000Z`);
  const weekWon = countStage('won', weekAgo);

  // Real consecutive-day streak
  const activeDates = new Set(
    (db.prepare("SELECT DISTINCT substr(discovered_at, 1, 10) AS d FROM leads WHERE is_demo = 0 ORDER BY d DESC LIMIT 60").all() as unknown as Array<{ d: string }>).map((r) => r.d),
  );
  let streakDays = 0;
  for (let i = 0; i < 60; i++) {
    if (activeDates.has(dayIso(-i, now))) streakDays++;
    else break;
  }

  const leaderboard = db.prepare(`
    SELECT
      source,
      COUNT(*) AS collected,
      SUM(CASE WHEN pipeline_stage = 'won' THEN 1 ELSE 0 END) AS won,
      SUM(CASE WHEN pipeline_stage = 'won' THEN deal_value ELSE 0 END) AS revenue
    FROM leads
    WHERE is_demo = 0
    GROUP BY source
    ORDER BY won DESC, revenue DESC, collected DESC
    LIMIT 8
  `).all() as unknown as Array<{ source: string; collected: number; won: number; revenue: number }>;

  const overdueReminders = Number((db.prepare('SELECT COUNT(*) AS n FROM lead_reminders WHERE done = 0 AND due_at < ?').get(now.toISOString()) as { n: number }).n);
  const hotUncontacted = Number((db.prepare("SELECT COUNT(*) AS n FROM leads WHERE is_demo = 0 AND score >= 75 AND pipeline_stage = 'new'").get() as { n: number }).n);
  const totalLeads = Number((db.prepare('SELECT COUNT(*) AS n FROM leads WHERE is_demo = 0').get() as { n: number }).n);

  let nextBestAction: { titleFa: string; detailFa: string; targetView: string };
  if (totalLeads === 0) {
    nextBestAction = { titleFa: 'اولین سرنخ‌های واقعی را ثبت کنید', detailFa: 'با ویزارد شروع سریع، شهر و صنف خود را انتخاب کنید تا اولین ۱۰ سرنخ آماده شوند.', targetView: 'dashboard' };
  } else if (overdueReminders > 0) {
    nextBestAction = { titleFa: `${overdueReminders} پیگیری عقب‌افتاده دارید`, detailFa: 'پیگیری‌های معوقه بیشترین احتمال تبدیل به فروش را دارند؛ همین حالا بررسی کنید.', targetView: 'growth' };
  } else if (hotUncontacted > 0) {
    nextBestAction = { titleFa: `${hotUncontacted} سرنخ داغ بدون تماس آماده است`, detailFa: 'از تب «۲۰ سرنخ داغ امروز» اولین پیام تأییدشده را آماده کنید.', targetView: 'growth' };
  } else {
    nextBestAction = { titleFa: 'روند روزانه عالی پیش می‌رود!', detailFa: 'نتایج تماس‌های امروز را در CRM ثبت کنید تا آمار بازده منابع دقیق‌تر شود.', targetView: 'growth' };
  }

  return {
    generatedAt: now.toISOString(),
    realDataOnly: true,
    cards: { todayLeads, yesterdayLeads, weekLeads, todayContacted, weekWon },
    streakDays,
    goals,
    progress: {
      dailyLeadsPct: Math.min(100, Math.round((todayLeads / Math.max(1, goals.dailyLeadsGoal)) * 100)),
      dailyContactedPct: Math.min(100, Math.round((todayContacted / Math.max(1, goals.dailyContactedGoal)) * 100)),
      weeklyWonPct: Math.min(100, Math.round((weekWon / Math.max(1, goals.weeklyWonGoal)) * 100)),
    },
    leaderboard,
    nextBestAction,
  };
}

export function installMotivationalDashboardRoutes(app: Express): void {
  app.get('/api/dashboard/motivation', (_req, res) => {
    res.json(buildMotivationalDashboard());
  });

  app.post('/api/dashboard/goals', (req, res) => {
    const b = (req.body ?? {}) as Partial<DashboardGoals>;
    const cur = readGoals();
    const next: DashboardGoals = {
      dailyLeadsGoal: Math.max(1, Math.min(500, Math.trunc(Number(b.dailyLeadsGoal) || cur.dailyLeadsGoal))),
      dailyContactedGoal: Math.max(1, Math.min(500, Math.trunc(Number(b.dailyContactedGoal) || cur.dailyContactedGoal))),
      weeklyWonGoal: Math.max(1, Math.min(200, Math.trunc(Number(b.weeklyWonGoal) || cur.weeklyWonGoal))),
    };
    db.prepare(`
      INSERT INTO app_settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(GOALS_KEY, JSON.stringify(next));
    res.json({ ok: true, goals: next });
  });
}
