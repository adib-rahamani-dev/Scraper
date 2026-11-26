export const BROWSER_INTERVAL_MS=30_000;
export const MAX_BROWSER_ADS=20;
export const HOURLY_BROWSER_LIMIT=20;

let runtimeBrowserInterval = BROWSER_INTERVAL_MS;
let runtimeMaxBrowserAds = MAX_BROWSER_ADS;
let runtimeHourlyLimit = HOURLY_BROWSER_LIMIT;
let runtimePerSourceIntervals: Record<string, number> = {};

export function setConfiguredBrowserInterval(ms: number) {
  runtimeBrowserInterval = Math.max(2_000, Math.min(60_000, Number(ms) || BROWSER_INTERVAL_MS));
}
export function getConfiguredBrowserInterval(source?: string) {
  if (source && runtimePerSourceIntervals[source]) return runtimePerSourceIntervals[source]!;
  return runtimeBrowserInterval;
}
export function setConfiguredMaxBrowserAds(count: number) {
  runtimeMaxBrowserAds = Math.max(1, Math.min(100, Math.round(Number(count) || MAX_BROWSER_ADS)));
}
export function getConfiguredMaxBrowserAds() {
  return runtimeMaxBrowserAds;
}
export function setConfiguredHourlyLimit(limit: number) {
  runtimeHourlyLimit = Math.max(5, Math.min(500, Math.round(Number(limit) || HOURLY_BROWSER_LIMIT)));
}
export function getConfiguredHourlyLimit() {
  return runtimeHourlyLimit;
}
export function setConfiguredSourceIntervals(map: Record<string, number | undefined>) {
  const next: Record<string, number> = {};
  for (const [key, val] of Object.entries(map || {})) {
    if (Number.isFinite(val)) next[key] = Math.max(2_000, Math.min(60_000, Number(val)));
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
