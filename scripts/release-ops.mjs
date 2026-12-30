import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/**
 * Deterministically assigns a machine HWID hash into bucket 0..99 for staged rollouts.
 */
export function isEligibleForStagedRollout(hwidHash, rolloutPercent, version = '') {
  const pct = Math.max(0, Math.min(100, Math.trunc(Number(rolloutPercent) || 0)));
  if (pct >= 100) return true;
  if (pct <= 0) return false;
  const digest = createHash('sha256').update(`${version}::${String(hwidHash).toLowerCase()}`).digest();
  const bucket = digest[0] % 100;
  return bucket < pct;
}

export function buildReleaseUpdatePolicy({
  version,
  rolloutPercent = 100,
  securityCritical = false,
  securityNoticeFa = '',
}) {
  const forceUpdate = Boolean(securityCritical);
  if (forceUpdate && !String(securityNoticeFa).trim()) {
    throw new Error('به‌روزرسانی اجباری فقط برای موارد امنیتی مجاز است و نیازمند متن هشدار فارسی است.');
  }
  return {
    version,
    rolloutPercent: Math.max(1, Math.min(100, Math.trunc(Number(rolloutPercent) || 100))),
    forceUpdate,
    securityNoticeFa: forceUpdate ? String(securityNoticeFa).trim() : '',
  };
}

export function generateChangelogFromGit(limit = 20) {
  try {
    const out = execFileSync('git', ['log', `-n`, String(Math.max(1, Math.min(100, limit))), '--pretty=format:- %h %s'], {
      encoding: 'utf8',
    });
    return out.trim();
  } catch {
    return '- (تاریخچه git در دسترس نیست)';
  }
}

export function runReleaseChecklist() {
  return [
    { item: 'CI pipeline green (typecheck + full vitest suite + build + extension SHA)', required: true },
    { item: 'Authenticode signing configured on Windows release runner (no unsigned release)', required: true },
    { item: 'Persian changelog reviewed for end-users', required: true },
    { item: 'Staged rollout % configured (recommended: 10% -> 50% -> 100%)', required: true },
    { item: 'Rollback drill verified on staging root without touching data/licenses/profiles', required: true },
  ];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cmd = process.argv[2] || 'checklist';
  if (cmd === 'changelog') {
    console.log(generateChangelogFromGit(Number(process.argv[3]) || 25));
  } else {
    console.log(JSON.stringify(runReleaseChecklist(), null, 2));
  }
}
