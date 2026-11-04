import type { DatabaseSync } from 'node:sqlite';
import type { DashboardData } from '../shared/types.js';

// ISO timestamps remain stored in UTC. Reporting groups them into Tehran calendar days.
// The reference instant is injectable so midnight and comparison windows are testable.
export function dashboardMetrics(db: DatabaseSync, now = new Date()): Pick<DashboardData, 'stats' | 'sourceCounts' | 'dailyCounts' | 'insights'> {
  const instant = now.toISOString();
  const records = `SELECT source,city,NULLIF(TRIM(phone),'') AS phone,discovered_at AS recorded_at FROM leads
    UNION ALL SELECT source,city,NULLIF(TRIM(phone),''),saved_at FROM captured_ads`;
  const scalar = (sql: string) => Number((db.prepare(sql).get() as {value: number}).value ?? 0);
  const recentDays = db.prepare(`WITH RECURSIVE dates(day) AS (
    SELECT date(?,'+03:30','-13 days') UNION ALL SELECT date(day,'+1 day') FROM dates WHERE day < date(?,'+03:30')
    ), records AS (${records})
    SELECT dates.day,COUNT(records.recorded_at) AS count FROM dates
    LEFT JOIN records ON date(records.recorded_at,'+03:30')=dates.day GROUP BY dates.day ORDER BY dates.day`).all(instant, instant) as unknown as Array<{day: string; count: number}>;
  const dailyCounts = recentDays.slice(-7);
  const withPhone = scalar(`SELECT COUNT(*) AS value FROM (${records}) WHERE phone IS NOT NULL`);
  const uniquePhones = scalar(`SELECT COUNT(DISTINCT phone) AS value FROM (${records}) WHERE phone IS NOT NULL`);
  const totalLeads = scalar(`SELECT COUNT(*) AS value FROM (${records})`);
  const publicRuns = db.prepare("SELECT status,COUNT(*) AS count FROM runs WHERE history_batch='' GROUP BY status").all() as unknown as Array<{status: string; count: number}>;
  const captureRuns = db.prepare("SELECT status,COUNT(*) AS count FROM captured_ads_runs WHERE history_batch='' GROUP BY status").all() as unknown as Array<{status: string; count: number}>;
  return {
    stats: {
      totalLeads, uniquePhones, todayLeads: dailyCounts.at(-1)?.count ?? 0,
      activeProjects: scalar("SELECT COUNT(*) AS value FROM projects WHERE status != 'paused'"),
      runningJobs: [...publicRuns,...captureRuns].filter(run => ['running','queued'].includes(run.status)).reduce((sum,run) => sum+run.count,0),
      averageScore: Math.round(scalar('SELECT COALESCE(AVG(score),0) AS value FROM leads')),
    },
    sourceCounts: db.prepare(`SELECT source,COUNT(*) AS count FROM (${records}) GROUP BY source ORDER BY count DESC,source`).all() as unknown as Array<{source: string; count: number}>,
    dailyCounts,
    insights: {
      timeZone: 'Asia/Tehran',
      publicLeads: scalar('SELECT COUNT(*) AS value FROM leads'),
      capturedAds: scalar('SELECT COUNT(*) AS value FROM captured_ads'),
      withPhone, withoutPhone: totalLeads-withPhone, repeatedPhones: withPhone-uniquePhones,
      weekCurrent: dailyCounts.reduce((sum,day) => sum+day.count,0),
      weekPrevious: recentDays.slice(0,7).reduce((sum,day) => sum+day.count,0),
      recentDays,
      cities: db.prepare(`SELECT TRIM(city) AS city,COUNT(*) AS count FROM (${records}) WHERE TRIM(city)!='' GROUP BY TRIM(city) ORDER BY count DESC,city LIMIT 5`).all() as unknown as Array<{city: string; count: number}>,
      leadStatuses: db.prepare('SELECT status,COUNT(*) AS count FROM leads GROUP BY status').all() as unknown as Array<{status: string; count: number}>,
      publicRuns, captureRuns,
    },
  };
}
