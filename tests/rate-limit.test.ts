import { rmSync } from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';

const isolatedDir = vi.hoisted(() => {
  const { mkdtempSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'lr-rate-limit-'));
  process.env.DATABASE_PATH = join(dir, 'test.db');
  return dir;
});

import { DEFAULT_RATE_LIMITS, db, getRateLimitConfig, saveRateLimitConfig } from '../src/server/db.js';

afterAll(() => {
  try { db.close(); } catch { /* ignore */ }
  try { rmSync(isolatedDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('rate limit configuration system', () => {
  it('returns valid default configuration when unconfigured', () => {
    const config = getRateLimitConfig();
    expect(config).toBeDefined();
    expect(config.crawlDelayMs).toBeGreaterThanOrEqual(15_000);
    expect(config.maxConcurrency).toBeGreaterThanOrEqual(1);
    expect(config.maxConcurrency).toBeLessThanOrEqual(2);
    expect(config.browserIntervalMs).toBeGreaterThanOrEqual(30_000);
    expect(config.hourlyBrowserLimit).toBeLessThanOrEqual(20);
    expect(config.maxBrowserAds).toBeLessThanOrEqual(20);
    expect(config.maxLoginAttempts).toBeGreaterThanOrEqual(3);
    expect(config.lockoutMinutes).toBeGreaterThanOrEqual(1);
  });

  it('updates and clamps rate limit bounds safely (A1)', () => {
    const saved = saveRateLimitConfig({
      crawlDelayMs: 25_000,
      maxConcurrency: 2,
      browserIntervalMs: 40_000,
      hourlyBrowserLimit: 15,
      maxBrowserAds: 15,
      maxPagesPerJob: 40,
      maxLoginAttempts: 8,
      lockoutMinutes: 4,
    });
    expect(saved.crawlDelayMs).toBe(25_000);
    expect(saved.maxConcurrency).toBe(2);
    expect(saved.browserIntervalMs).toBe(40_000);
    expect(saved.hourlyBrowserLimit).toBe(15);
    expect(saved.maxBrowserAds).toBe(15);
    expect(saved.maxPagesPerJob).toBe(40);
    expect(saved.maxLoginAttempts).toBe(8);
    expect(saved.lockoutMinutes).toBe(4);

    // Verify persistence
    const reloaded = getRateLimitConfig();
    expect(reloaded.crawlDelayMs).toBe(25_000);
    expect(reloaded.maxConcurrency).toBe(2);
    expect(reloaded.browserIntervalMs).toBe(40_000);

    // Clamping test: should enforce A1 floor and ceiling bounds
    const clamped = saveRateLimitConfig({
      crawlDelayMs: 500,
      maxConcurrency: 99,
      browserIntervalMs: 2_000,
      hourlyBrowserLimit: 500,
      maxBrowserAds: 100,
      maxPagesPerJob: 500,
    });
    expect(clamped.crawlDelayMs).toBe(15_000);
    expect(clamped.maxConcurrency).toBe(2);
    expect(clamped.browserIntervalMs).toBe(30_000);
    expect(clamped.hourlyBrowserLimit).toBe(20);
    expect(clamped.maxBrowserAds).toBe(20);
    expect(clamped.maxPagesPerJob).toBe(50);

    // Restore to standard defaults
    saveRateLimitConfig(DEFAULT_RATE_LIMITS);
  });
});
