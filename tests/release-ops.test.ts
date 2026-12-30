import { describe, expect, it } from 'vitest';
// @ts-expect-error ESM script without declaration file
import { buildReleaseUpdatePolicy, isEligibleForStagedRollout, runReleaseChecklist } from '../scripts/release-ops.mjs';

describe('release ops (Item 31)', () => {
  it('buckets HWID hashes deterministically for staged rollout %', () => {
    expect(isEligibleForStagedRollout('a'.repeat(64), 0, '4.1.0')).toBe(false);
    expect(isEligibleForStagedRollout('a'.repeat(64), 100, '4.1.0')).toBe(true);
    let hit = 0;
    for (let i = 0; i < 200; i++) {
      if (isEligibleForStagedRollout(i.toString(16).padStart(64, '0'), 25, '4.1.0')) hit++;
    }
    expect(hit).toBeGreaterThan(20);
    expect(hit).toBeLessThan(85);
  });

  it('allows forced updates ONLY when securityCritical=true with Persian notice', () => {
    expect(() => buildReleaseUpdatePolicy({ version: '4.1.0', securityCritical: true })).toThrow();
    const policy = buildReleaseUpdatePolicy({
      version: '4.1.1',
      rolloutPercent: 100,
      securityCritical: true,
      securityNoticeFa: 'به‌روزرسانی امنیتی ضروری برای محافظت از لایسنس و داده‌ها.',
    });
    expect(policy.forceUpdate).toBe(true);
    expect(runReleaseChecklist().length).toBeGreaterThanOrEqual(5);
  });
});
