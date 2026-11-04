export const BROWSER_INTERVAL_MS=30_000;
export const MAX_BROWSER_ADS=20;

let runtimeBrowserInterval = BROWSER_INTERVAL_MS;
export function setConfiguredBrowserInterval(ms: number) {
  runtimeBrowserInterval = Math.max(2_000, Math.min(60_000, ms));
}
export function getConfiguredBrowserInterval() {
  return runtimeBrowserInterval;
}

// Fixed pacing reduces load. This is not fingerprinting or bot-detection evasion.
export async function waitForBrowserSlot(
  source: string,
  read: (source: string) => number,
  write: (source: string, next: number) => void,
  cancelled: () => boolean,
  sleep: (ms: number) => Promise<unknown>,
  now: () => number = Date.now,
  intervalMs: number = runtimeBrowserInterval,
) {
  while (!cancelled()) {
    const remaining = read(source) - now();
    if (remaining <= 0) { write(source, now() + intervalMs); return true; }
    await sleep(Math.min(remaining, 1000));
  }
  return false;
}
