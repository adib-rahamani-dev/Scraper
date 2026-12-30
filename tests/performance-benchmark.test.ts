import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { getMemoryGuardSnapshot, registerBackgroundJob, cancelBackgroundJob } from '../src/server/performance.js';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-bench-'));

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('performance: 100k+ indexed leads benchmark & job guard (Item 28)', () => {
  it('seeds 100,000 leads and runs indexed filtered pagination fast within memory guard', () => {
    const conn = new DatabaseSync(join(tempDir, 'bench-100k.db'));
    conn.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE leads (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source TEXT NOT NULL,
        title TEXT NOT NULL,
        phone TEXT NOT NULL UNIQUE,
        city TEXT NOT NULL,
        score INTEGER NOT NULL,
        pipeline_stage TEXT NOT NULL DEFAULT 'new'
      );
      CREATE INDEX idx_leads_city_score ON leads(city, score DESC);
      CREATE INDEX idx_leads_source ON leads(source);
    `);

    const cities = ['تهران', 'اصفهان', 'شیراز', 'مشهد', 'تبریز'];
    const sources = ['google-maps', 'neshan', 'balad', 'avval', 'divar'];

    const tInsertStart = performance.now();
    conn.exec('BEGIN;');
    const stmt = conn.prepare('INSERT INTO leads (source, title, phone, city, score, pipeline_stage) VALUES (?, ?, ?, ?, ?, ?)');
    for (let i = 0; i < 100_000; i++) {
      stmt.run(
        sources[i % 5]!,
        `کسب‌وکار نمونه ${i}`,
        `09${String(100000000 + i)}`,
        cities[i % 5]!,
        (i * 17) % 101,
        i % 20 === 0 ? 'won' : 'new',
      );
    }
    conn.exec('COMMIT;');
    const insertMs = Math.round(performance.now() - tInsertStart);

    const tQueryStart = performance.now();
    const topRows = conn.prepare('SELECT id, title, city, score FROM leads WHERE city = ? AND score >= 80 ORDER BY score DESC LIMIT 50').all('تهران');
    const queryMs = Math.round((performance.now() - tQueryStart) * 100) / 100;

    const mem = getMemoryGuardSnapshot();
    console.log(`[BENCHMARK 100k] insertMs=${insertMs}ms indexedTop50QueryMs=${queryMs}ms rssMb=${mem.rssMb}MB heapMb=${mem.heapUsedMb}MB`);

    expect(topRows).toHaveLength(50);
    expect(queryMs).toBeLessThan(250);
    expect(mem.withinBudget).toBe(true);
    conn.close();
  }, 30_000);

  it('tracks and cancels background jobs cleanly', () => {
    const job = registerBackgroundJob('بازمحاسبه امتیاز', 100);
    job.update(45, 'در حال پردازش');
    expect(job.signal.aborted).toBe(false);
    expect(cancelBackgroundJob(job.id)).toBe(true);
    expect(job.signal.aborted).toBe(true);
  });
});
