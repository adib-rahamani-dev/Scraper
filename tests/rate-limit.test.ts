import { describe, expect, it } from 'vitest';
import { DEFAULT_RATE_LIMITS, getRateLimitConfig, saveRateLimitConfig } from '../src/server/db.js';

describe('rate limit configuration system', () => {
  it('returns valid default configuration when unconfigured', () => {
    const config = getRateLimitConfig();
    expect(config).toBeDefined();
    expect(config.crawlDelayMs).toBeGreaterThanOrEqual(1000);
    expect(config.maxConcurrency).toBeGreaterThanOrEqual(1);
    expect(config.browserIntervalMs).toBeGreaterThanOrEqual(2000);
    expect(config.maxLoginAttempts).toBeGreaterThanOrEqual(3);
    expect(config.lockoutMinutes).toBeGreaterThanOrEqual(1);
  });

  it('updates and clamps rate limit bounds safely', () => {
    const saved = saveRateLimitConfig({
      crawlDelayMs: 2500,
      maxConcurrency: 5,
      browserIntervalMs: 8000,
      maxPagesPerJob: 50,
      maxLoginAttempts: 8,
      lockoutMinutes: 4,
    });
    expect(saved.crawlDelayMs).toBe(2500);
    expect(saved.maxConcurrency).toBe(5);
    expect(saved.browserIntervalMs).toBe(8000);
    expect(saved.maxPagesPerJob).toBe(50);
    expect(saved.maxLoginAttempts).toBe(8);
    expect(saved.lockoutMinutes).toBe(4);

    // Verify persistence
    const reloaded = getRateLimitConfig();
    expect(reloaded.crawlDelayMs).toBe(2500);
    expect(reloaded.maxConcurrency).toBe(5);

    // Clamping test: should not accept negative or absurdly high concurrency
    const clamped = saveRateLimitConfig({
      crawlDelayMs: 500, // below min 1000 -> clamped to 1000
      maxConcurrency: 99, // above max 8 -> clamped to 8
    });
    expect(clamped.crawlDelayMs).toBe(1000);
    expect(clamped.maxConcurrency).toBe(8);

    // Restore to standard defaults
    saveRateLimitConfig(DEFAULT_RATE_LIMITS);
  });
});
