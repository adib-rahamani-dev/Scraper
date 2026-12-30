import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-motiv-'));
process.env.DATABASE_PATH = join(tempDir, 'motiv.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('motivational dashboard with zero fake numbers (Item 24)', () => {
  it('computes honest zeroes when empty, then real streak, goal %, leaderboard, and next best action', async () => {
    const { createProject, createRun, insertLead } = await import('../src/server/db.js');
    const { buildMotivationalDashboard } = await import('../src/server/motivational-dashboard.js');

    const empty = buildMotivationalDashboard();
    expect(empty.realDataOnly).toBe(true);
    expect(empty.cards.todayLeads).toBe(0);
    expect(empty.streakDays).toBe(0);
    expect(empty.nextBestAction.titleFa).toContain('اولین سرنخ');

    const p = createProject({ name: 'انگیزشی', targetUrl: 'https://iran-tejarat.com', source: 'iran-tejarat', city: 'تهران', keywords: [], maxPages: 5, delayMs: 15000 });
    const r = createRun(p.id);
    insertLead({ projectId: p.id, runId: r.id, source: 'google-maps', title: 'سرنخ داغ امروز', phone: '09000016001', city: 'تهران', category: 'کلینیک', url: 'https://a.test', score: 90, isBusiness: true });

    const live = buildMotivationalDashboard();
    expect(live.cards.todayLeads).toBe(1);
    expect(live.streakDays).toBe(1);
    expect(live.leaderboard[0]?.source).toBe('google-maps');
    expect(live.nextBestAction.titleFa).toContain('سرنخ داغ');
  });
});
