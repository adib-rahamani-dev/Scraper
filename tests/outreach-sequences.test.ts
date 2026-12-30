import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';
import {
  INDUSTRY_OUTREACH_TEMPLATES,
  computeBestSendTimeHints,
  isWithinIranWorkingHours,
  resolveSafeDailyCap,
} from '../src/shared/outreach-library.js';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-seq-'));
process.env.DATABASE_PATH = join(tempDir, 'seq.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('safe outreach library & sequences (Item 12)', () => {
  it('provides Persian templates for all 5 target industries with safe opt-out note', () => {
    const industries = new Set(INDUSTRY_OUTREACH_TEMPLATES.map((t) => t.industry));
    expect(industries).toEqual(new Set(['real_estate', 'clinic', 'shop', 'services', 'b2b']));
    for (const tpl of INDUSTRY_OUTREACH_TEMPLATES) {
      expect(tpl.body).toContain('لغو');
    }
  });

  it('enforces Tehran working-hours guard and safe daily caps', () => {
    // 2026-12-29 is Tuesday. 08:00 UTC = 11:30 Tehran (allowed). 20:00 UTC = 23:30 Tehran (blocked).
    expect(isWithinIranWorkingHours(new Date('2026-12-29T08:00:00Z')).allowed).toBe(true);
    expect(isWithinIranWorkingHours(new Date('2026-12-29T20:00:00Z')).allowed).toBe(false);
    // 2026-12-25 is Friday in Tehran (blocked by default)
    expect(isWithinIranWorkingHours(new Date('2026-12-25T08:00:00Z')).allowed).toBe(false);
    expect(resolveSafeDailyCap('whatsapp', 999)).toBe(40);
    expect(resolveSafeDailyCap('telegram', 999)).toBe(35);
  });

  it('refuses fake best-time hints when fewer than 3 real replies exist', () => {
    expect(computeBestSendTimeHints(['2026-12-29T08:00:00Z']).enoughData).toBe(false);
    const hint = computeBestSendTimeHints([
      '2026-12-29T08:00:00Z', // 11:30 Tehran
      '2026-12-29T08:15:00Z', // 11:45 Tehran
      '2026-12-29T12:00:00Z', // 15:30 Tehran
    ]);
    expect(hint.enoughData).toBe(true);
    expect(hint.bestHourTehran).toBe(11);
  });

  it('persists sequences, auto-blacklists opt-out replies, and reports A/B stats', async () => {
    const { installOutreachSequenceRoutes } = await import('../src/server/outreach-sequences.js');
    const { isPhoneBlacklisted } = await import('../src/server/outreach-db.js');
    const app = express();
    app.use(express.json());
    installOutreachSequenceRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const seqRes = await fetch(`${base}/api/outreach/pro/sequences`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'دنباله کلینیک',
          platform: 'whatsapp',
          dailyCap: 500,
          steps: [
            { delayDays: 0, variant: 'A', templateKey: 'clinic_intro_a', body: 'سلام' },
            { delayDays: 3, variant: 'B', templateKey: 'clinic_intro_b', body: 'پیگیری' },
          ],
        }),
      });
      expect(seqRes.status).toBe(201);
      const seq = (await seqRes.json()) as { safeDailyCap: number };
      expect(seq.safeDailyCap).toBe(40);

      // Interested reply
      await fetch(`${base}/api/outreach/pro/replies`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone: '09000004001', platform: 'whatsapp', templateKey: 'clinic_intro_a', variant: 'A', sentiment: 'interested' }),
      });

      // Opt-out reply automatically blacklists phone!
      const optRes = await fetch(`${base}/api/outreach/pro/replies`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone: '09000004002', platform: 'whatsapp', templateKey: 'clinic_intro_b', variant: 'B', optOut: true }),
      });
      expect((await optRes.json() as { autoBlacklisted: boolean }).autoBlacklisted).toBe(true);
      expect(isPhoneBlacklisted('09000004002')).toBe(true);

      const abRes = await fetch(`${base}/api/outreach/pro/ab-stats`);
      const ab = (await abRes.json()) as { stats: Array<{ template_key: string; interested: number }> };
      expect(ab.stats.find((s) => s.template_key === 'clinic_intro_a')?.interested).toBe(1);
    } finally {
      server.close();
    }
  });
});
