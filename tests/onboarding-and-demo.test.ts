import { rmSync } from 'node:fs';
import express from 'express';
import { afterAll, describe, expect, it, vi } from 'vitest';

const isolatedDir = vi.hoisted(() => {
  const { mkdtempSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'lr-onboarding-demo-'));
  process.env.DATABASE_PATH = join(dir, 'test.db');
  return dir;
});

import { isSyntheticDemoPhone } from '../src/shared/demo-dataset.js';
import { clearDemoLeads, getOnboardingState, installOnboardingRoutes, seedDemoLeads } from '../src/server/onboarding-routes.js';
import { createProject, createRun, db, insertLead, listLeads } from '../src/server/db.js';
import { ensureOutreachSchema } from '../src/server/outreach-db.js';

describe('Part 0.2 onboarding wizard and safe isolated demo mode', () => {
  afterAll(() => {
    try { db.close(); } catch { /* ignore */ }
    rmSync(isolatedDir, { recursive: true, force: true });
  });

  it('marks synthetic demo numbers strictly and isolates demo leads from real leads and exports', () => {
    expect(isSyntheticDemoPhone('09000001001')).toBe(true);
    expect(isSyntheticDemoPhone('02100001004')).toBe(true);
    expect(isSyntheticDemoPhone('09123456789')).toBe(false);

    // Insert 1 real lead
    const realProj = createProject({ name: 'پروژه واقعی', targetUrl: 'https://example.ir', source: 'generic', city: 'تهران', keywords: ['واقعی'], maxPages: 5, delayMs: 15_000 });
    const realRun = createRun(realProj.id);
    insertLead({ projectId: realProj.id, runId: realRun.id, source: 'generic', title: 'شرکت واقعی الف', phone: '02188001122', city: 'تهران', category: 'خدمات', url: 'https://example.ir/real', score: 88, isBusiness: true });

    // Seed 10 demo leads
    const seeded = seedDemoLeads('اصفهان', 'کلینیک زیبایی', 'find-customers');
    expect(seeded.inserted).toBe(10);
    expect(seeded.totalDemo).toBe(10);

    const allLeads = listLeads({ limit: 100 });
    expect(allLeads).toHaveLength(11);
    expect(allLeads.filter((l) => l.isDemo)).toHaveLength(10);
    expect(allLeads.filter((l) => l.isDemo).every((l) => l.title.startsWith('[نمونه دمو]'))).toBe(true);

    // Default export exclusion filter hides demo leads cleanly
    const exportableLeads = listLeads({ excludeDemo: true, limit: 100 });
    expect(exportableLeads).toHaveLength(1);
    expect(exportableLeads[0]?.title).toBe('شرکت واقعی الف');

    // Clear demo removes ONLY demo leads & projects
    const cleared = clearDemoLeads();
    expect(cleared.deletedLeads).toBe(10);
    expect(cleared.deletedProjects).toBe(1);
    const remaining = listLeads({ limit: 100 });
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.phone).toBe('02188001122');
    expect(getOnboardingState().demoModeActive).toBe(false);
  });

  it('serves onboarding state, seed-demo, and clear-demo endpoints cleanly', async () => {
    ensureOutreachSchema();
    const app = express();
    app.use(express.json());
    installOnboardingRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((r) => server.once('listening', r));
    const { port } = server.address() as { port: number };
    const base = `http://127.0.0.1:${port}`;

    try {
      const seedRes = await fetch(`${base}/api/onboarding/seed-demo`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ city: 'شیراز', category: 'مبلمان', goal: 'find-suppliers' }),
      });
      expect(seedRes.status).toBe(201);
      expect(((await seedRes.json()) as { inserted: number }).inserted).toBe(10);

      const saveRes = await fetch(`${base}/api/onboarding/state`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ completed: true, city: 'شیراز', category: 'مبلمان', goal: 'find-suppliers', firstMessageApproved: true }),
      });
      expect(saveRes.status).toBe(200);
      const state = (await saveRes.json()) as { completed: boolean; demoModeActive: boolean; firstMessageApproved: boolean };
      expect(state.completed).toBe(true);
      expect(state.demoModeActive).toBe(true);
      expect(state.firstMessageApproved).toBe(true);

      const clearRes = await fetch(`${base}/api/onboarding/clear-demo`, { method: 'POST', body: '{}' });
      expect(clearRes.status).toBe(200);
      expect(((await clearRes.json()) as { deletedLeads: number }).deletedLeads).toBe(10);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
