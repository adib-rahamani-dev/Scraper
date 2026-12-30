export const BROWSER_INTERVAL_MS = 30_000;
export const MAX_BROWSER_INTERVAL_MS = 60_000;
export const MAX_BROWSER_ADS = 20;
export const HOURLY_BROWSER_LIMIT = 20;
export const MIN_PUBLIC_CRAWL_DELAY_MS = 15_000;
export const MAX_PUBLIC_CRAWL_DELAY_MS = 60_000;

let runtimeBrowserInterval = BROWSER_INTERVAL_MS;
let runtimeMaxBrowserAds = MAX_BROWSER_ADS;
let runtimeHourlyLimit = HOURLY_BROWSER_LIMIT;
let runtimePerSourceIntervals: Record<string, number> = {};

function clampBrowserInterval(ms: number): number {
  const n = Number(ms);
  return Math.max(BROWSER_INTERVAL_MS, Math.min(MAX_BROWSER_INTERVAL_MS, Number.isFinite(n) ? n : BROWSER_INTERVAL_MS));
}

export function setConfiguredBrowserInterval(ms: number) {
  runtimeBrowserInterval = clampBrowserInterval(ms);
}
export function getConfiguredBrowserInterval(source?: string) {
  if (source && runtimePerSourceIntervals[source]) return runtimePerSourceIntervals[source]!;
  return runtimeBrowserInterval;
}
export function setConfiguredMaxBrowserAds(count: number) {
  const n = Number(count);
  runtimeMaxBrowserAds = Math.max(1, Math.min(MAX_BROWSER_ADS, Math.round(Number.isFinite(n) ? n : MAX_BROWSER_ADS)));
}
export function getConfiguredMaxBrowserAds() {
  return runtimeMaxBrowserAds;
}
export function setConfiguredHourlyLimit(limit: number) {
  const n = Number(limit);
  runtimeHourlyLimit = Math.max(5, Math.min(HOURLY_BROWSER_LIMIT, Math.round(Number.isFinite(n) ? n : HOURLY_BROWSER_LIMIT)));
}
export function getConfiguredHourlyLimit() {
  return runtimeHourlyLimit;
}
export function setConfiguredSourceIntervals(map: Record<string, number | undefined>) {
  const next: Record<string, number> = {};
  for (const [key, val] of Object.entries(map || {})) {
    if (Number.isFinite(val)) {
      const minMs = ['iran-tejarat', 'niyazban', 'generic'].includes(key) ? MIN_PUBLIC_CRAWL_DELAY_MS : BROWSER_INTERVAL_MS;
      next[key] = Math.max(minMs, Math.min(MAX_BROWSER_INTERVAL_MS, Number(val)));
    }
  }
  runtimePerSourceIntervals = next;
}

// Fixed/configured pacing reduces load. This is not fingerprinting or bot-detection evasion.
export async function waitForBrowserSlot(
  source: string,
  read: (source: string) => number,
  write: (source: string, next: number) => void,
  cancelled: () => boolean,
  sleep: (ms: number) => Promise<unknown>,
  now: () => number = Date.now,
  intervalMs?: number,
) {
  const effectiveInterval = intervalMs ?? getConfiguredBrowserInterval(source);
  while (!cancelled()) {
    const remaining = read(source) - now();
    if (remaining <= 0) { write(source, now() + effectiveInterval); return true; }
    await sleep(Math.min(remaining, 1000));
  }
  return false;
}
