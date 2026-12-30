import { lookup } from 'node:dns/promises';
import { extractPage, scoreLead } from './extractor.js';
import { getProject, getRateLimitConfig, getRun, insertLead, setProjectStatus, updateRun } from './db.js';
import { isBrowserOnlySourceUrl, isSafeCrawlPath, isSameSite, validatePublicUrl } from './policy.js';
import { resolveAdapter } from './adapters.js';
import { recordSourceFailure, recordSourceSuccess } from './source-health.js';

const activeJobs = new Map<number, AbortController>();
const pendingJobs: number[] = [];
const robotsCache = new Map<string, { at: number; text: string }>();
const sourceStats = new Map<string, { lastRequestAt: number; backoffCount: number; pagesFetched: number }>();
const userAgent = process.env.CRAWLER_USER_AGENT ?? 'LeadRadar/0.1 (+local research tool; respects robots.txt)';
const manualOnlySources = new Set(['divar', 'sheypoor']);

export function getCrawlerTelemetry() {
  return {
    activeJobsCount: activeJobs.size,
    pendingJobsCount: pendingJobs.length,
    activeRunIds: [...activeJobs.keys()],
    sources: Object.fromEntries(sourceStats.entries()),
  };
}

class SourceAccessError extends Error {}
class ManualSourceError extends SourceAccessError {}

function normalizeForMatch(value: string): string {
  return value.toLowerCase().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ').trim();
}

function matchesProjectTopic(candidate: { title: string; description: string; category: string }, keywords: string[]): boolean {
  if (!keywords.length) return true;
  // A broad category/breadcrumb can describe the search page rather than the
  // individual listing. Relevance must therefore be proven by the ad title.
  const haystack = normalizeForMatch(candidate.title);
  const synonymGroups: Record<string, string[]> = {
    'موبایل': ['موبایل', 'گوشی', 'تلفن همراه', 'اسمارت فون', 'آیفون', 'سامسونگ', 'شیائومی'],
    'خودرو': ['خودرو', 'ماشین', 'اتومبیل'],
    'املاک': ['املاک', 'ملک', 'آپارتمان', 'خانه', 'زمین'],
  };
  return keywords.some((keyword) => {
    const normalized = normalizeForMatch(keyword);
    const alternatives = synonymGroups[normalized] ?? [normalized];
    return alternatives.some((term) => term.length >= 2 && haystack.includes(term));
  });
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('cancelled')); }, { once: true });
  });
}

async function assertPublicDns(url: URL): Promise<void> {
  const results = await lookup(url.hostname, { all: true });
  for (const result of results) {
    const host = result.family === 6 ? `[${result.address}]` : result.address;
    validatePublicUrl(`${url.protocol}//${host}`);
  }
}

async function safeFetch(url: URL, init: RequestInit, maxRedirects = 5): Promise<Response> {
  const root = url;
  let current = url;
  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount++) {
    await assertPublicDns(current);
    const signal = init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000);
    const response = await fetch(current, { ...init, signal, redirect: 'manual' });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) return response;
    void response.body?.cancel().catch(() => {});
    const next = validatePublicUrl(new URL(location, current).toString());
    if (!isSameSite(next, root)) throw new Error('تغییر مسیر به دامنه دیگر مجاز نیست');
    current = next;
  }
  throw new Error('تعداد تغییر مسیر بیش از حد مجاز است');
}

async function readResponseTextBounded(response: Response, maxBytes: number, errorMessage: string): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error(errorMessage);
    return text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(errorMessage);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString('utf8');
}

/** Linear-time wildcard matcher immune to catastrophic regex backtracking (ReDoS). */
function pathMatchesRobots(rule: string, path: string): boolean {
  if (!rule) return false;
  const anchoredEnd = rule.endsWith('$');
  const pattern = (anchoredEnd ? rule.slice(0, -1) : rule).replace(/\*+/g, '*');
  let pi = 0;
  let si = 0;
  let starIdx = -1;
  let matchIdx = 0;
  while (si < path.length) {
    if (pi < pattern.length && pattern[pi] === '*') {
      starIdx = pi++;
      matchIdx = si;
    } else if (pi < pattern.length && pattern[pi] === path[si]) {
      pi++;
      si++;
    } else if (starIdx >= 0) {
      pi = starIdx + 1;
      si = ++matchIdx;
    } else {
      return false;
    }
  }
  while (pi < pattern.length && pattern[pi] === '*') pi++;
  if (anchoredEnd) return pi === pattern.length;
  return pi === pattern.length;
}

async function robotsAllows(url: URL, signal: AbortSignal): Promise<boolean> {
  const origin = url.origin;
  let cached = robotsCache.get(origin);
  if (!cached || Date.now() - cached.at > 60 * 60 * 1000) {
    try {
      const response = await safeFetch(new URL(`${origin}/robots.txt`), { headers: { 'user-agent': userAgent }, signal });
      if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`);
      cached = { at: Date.now(), text: response.ok ? await readResponseTextBounded(response, 128_000, 'فایل robots.txt بیش از حد بزرگ است') : '' };
    } catch {
      throw new SourceAccessError('قوانین robots.txt منبع در دسترس نیست؛ خزش برای احتیاط متوقف شد');
    }
    if (robotsCache.size > 200) {
      const firstKey = robotsCache.keys().next().value;
      if (firstKey) robotsCache.delete(firstKey);
    }
    robotsCache.set(origin, cached);
  }
  // Parse RFC 9309 groups properly so multi-agent blocks apply cleanly
  const lines = cached.text.split(/\r?\n/);
  const rules: Array<{ allow: boolean; path: string }> = [];
  let inApplicableGroup = false;
  let sawRule = false;
  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const uaMatch = /^user-agent\s*:\s*(.+)$/i.exec(line);
    if (uaMatch) {
      if (sawRule) {
        inApplicableGroup = false;
        sawRule = false;
      }
      const agent = uaMatch[1]!.trim().toLowerCase();
      if (agent === '*' || agent.includes('leadradar')) inApplicableGroup = true;
      continue;
    }
    const ruleMatch = /^(allow|disallow)\s*:\s*(.*)$/i.exec(line);
    if (ruleMatch && inApplicableGroup) {
      sawRule = true;
      const rulePath = ruleMatch[2]!.trim();
      if (rulePath) rules.push({ allow: ruleMatch[1]!.toLowerCase() === 'allow', path: rulePath });
    }
  }
  const path = `${url.pathname}${url.search}`;
  const matches = rules.filter((rule) => {
    const prefix = rule.path.replace(/\*.*$/, '').replace(/\$$/, '');
    return pathMatchesRobots(rule.path, path) || (!rule.path.includes('*') && !rule.path.endsWith('$') && path.startsWith(prefix));
  }).sort((a, b) => b.path.length - a.path.length || (a.allow ? -1 : 1));
  return matches[0]?.allow ?? true;
}

async function fetchHtml(url: URL, signal: AbortSignal, sourceId: string, runId: number): Promise<string> {
  const config = getRateLimitConfig();
  const maxAttempts = config.adaptiveBackoff ? 3 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const stat = sourceStats.get(sourceId) ?? { lastRequestAt: 0, backoffCount: 0, pagesFetched: 0 };
    stat.lastRequestAt = Date.now();
    sourceStats.set(sourceId, stat);

    const response = await safeFetch(url, {
      signal,
      headers: { 'user-agent': userAgent, accept: 'text/html,application/xhtml+xml', 'accept-language': 'fa-IR,fa;q=0.9,en;q=0.5' },
    });
    if ((response.status === 429 || response.status === 503) && config.adaptiveBackoff && attempt < maxAttempts) {
      const retryAfterSec = Number(response.headers.get('retry-after') ?? 0);
      const waitMs = Math.min(60_000, Math.max(config.crawlDelayMs * Math.pow(2, attempt), (Number.isFinite(retryAfterSec) ? retryAfterSec * 1000 : 0)));
      stat.backoffCount++;
      sourceStats.set(sourceId, stat);
      updateRun(runId, { message: `کاهش سرعت هوشمند (HTTP ${response.status})؛ انتظار ${Math.ceil(waitMs / 1000)} ثانیه…` });
      await wait(waitMs, signal);
      continue;
    }
    if ([401, 403, 429].includes(response.status)) throw new SourceAccessError(`منبع دسترسی را محدود کرده است (HTTP ${response.status})؛ اجرا متوقف شد`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) throw new Error('صفحه HTML نیست');
    const declaredLength = Number(response.headers.get('content-length') ?? 0);
    if (declaredLength > 2_500_000) throw new Error('حجم صفحه بیش از حد مجاز است');
    const html = await readResponseTextBounded(response, 2_500_000, 'حجم صفحه بیش از حد مجاز است');
    const pageTitle = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '';
    if (/(?:captcha|کپچا|ورود به حساب|تأیید هویت|login|sign in)/i.test(pageTitle)) {
      throw new SourceAccessError('صفحه ورود یا چالش امنیتی نمایش داده شد؛ اجرا متوقف شد');
    }
    stat.pagesFetched++;
    sourceStats.set(sourceId, stat);
    return html;
  }
  throw new SourceAccessError('منبع دسترسی را محدود کرده است؛ اجرا متوقف شد');
}

export function isRunActive(runId: number): boolean { return activeJobs.has(runId) || pendingJobs.includes(runId); }

export function cancelRun(runId: number): boolean {
  const controller = activeJobs.get(runId);
  if (controller) {
    controller.abort();
    return true;
  }
  const queuedIndex = pendingJobs.indexOf(runId);
  if (queuedIndex < 0) return false;
  pendingJobs.splice(queuedIndex, 1);
  updateRun(runId, { status: 'cancelled', finishedAt: new Date().toISOString(), message: 'اجرا پیش از شروع لغو شد' });
  return true;
}

export function startRun(runId: number): void {
  if (isRunActive(runId)) return;
  pendingJobs.push(runId);
  pumpQueue();
}

export async function runNow(runId: number): Promise<void> {
  if (isRunActive(runId)) return;
  const controller = new AbortController();
  activeJobs.set(runId, controller);
  try {
    await executeRun(runId, controller.signal);
  } finally {
    activeJobs.delete(runId);
  }
}

function pumpQueue(): void {
  const concurrency = getRateLimitConfig().maxConcurrency;
  while (activeJobs.size < concurrency && pendingJobs.length) {
    const runId = pendingJobs.shift()!;
    const controller = new AbortController();
    activeJobs.set(runId, controller);
    void executeRun(runId, controller.signal).finally(() => {
      activeJobs.delete(runId);
      pumpQueue();
    });
  }
}

async function executeRun(runId: number, signal: AbortSignal): Promise<void> {
  const run = getRun(runId);
  const project = run ? getProject(run.projectId) : null;
  if (!run || !project) return;
  setProjectStatus(project.id, 'running');
  updateRun(runId, { status: 'running', startedAt: new Date().toISOString(), progress: 2, message: 'در حال بررسی قوانین منبع…' });
  let pagesScanned = 0;
  let leadsFound = 0;
  let duplicatesSkipped = 0;
  let blockedPages = 0;
  let lastPageError = '';
  try {
    const root = validatePublicUrl(project.targetUrl);
    if(isBrowserOnlySourceUrl(root))throw new ManualSourceError('این منبع در مرورگر بررسی می‌شود؛ صفحهٔ یک کسب‌وکار را باز و تماس عمومی آن را با افزونه ثبت کن. خزش خودکار نقشه اجرا نشد.');
    const adapter = resolveAdapter(root, project.source);
    if (manualOnlySources.has(adapter.id) || manualOnlySources.has(project.source)
      || /(^|\.)(?:divar\.ir|sheypoor\.com)$/i.test(root.hostname)) {
      throw new ManualSourceError('این منبع برای شماره‌های محافظت‌شده نیازمند دسترسی رسمی است؛ صفحه هدف را برای بررسی دستی باز کنید. کد تأیید را در سایت اصلی وارد کنید.');
    }
    const queue: URL[] = [root];
    const visited = new Set<string>();
    while (queue.length && pagesScanned < project.maxPages) {
      if (signal.aborted) throw new Error('cancelled');
      const current = queue.shift()!;
      const key = current.toString().replace(/\/$/, '');
      if (visited.has(key)) continue;
      visited.add(key);
      if (!isSameSite(current, root) || !isSafeCrawlPath(current)) continue;
      const allowed = await robotsAllows(current, signal);
      if (!allowed) {
        blockedPages++;
        lastPageError = `robots.txt دسترسی به ${current.pathname} را مجاز نمی‌داند`;
        updateRun(runId, { blockedPages, message: 'یک صفحه طبق robots.txt کنار گذاشته شد' });
        continue;
      }
      try {
        const html = await fetchHtml(current, signal, adapter.id, runId);
        const data = extractPage(html, current);
        pagesScanned++;
        const candidates = data.leadCandidates.length ? data.leadCandidates : adapter.id === 'iran-tejarat' ? [] : [{
          title: data.title, description: data.description, phones: data.phones, city: data.city,
          category: data.category, url: current, isBusiness: data.isBusiness,
        }];
        if (adapter.isLikelyDetail(current) || data.phones.length || data.leadCandidates.length) {
          for (const candidate of candidates) {
            if (!matchesProjectTopic(candidate, project.keywords)) continue;
            for (const phone of candidate.phones) {
            const inserted = insertLead({
              projectId: project.id, runId, source: adapter.id, title: candidate.title, phone,
              city: candidate.city || project.city, category: candidate.category, url: candidate.url.toString(),
              score: scoreLead(candidate, project.keywords, project.city), isBusiness: candidate.isBusiness,
            });
            if (inserted) leadsFound++; else duplicatesSkipped++;
          }
          }
        }
        const eligibleLinks = data.links.filter((link) => isSameSite(link, root) && isSafeCrawlPath(link) && adapter.shouldFollow(link));
        eligibleLinks.sort((a, b) => Number(adapter.isLikelyDetail(b)) - Number(adapter.isLikelyDetail(a)));
        for (const link of eligibleLinks) {
          if (queue.length + visited.size >= project.maxPages * 5) break;
          if (!visited.has(link.toString().replace(/\/$/, ''))) queue.push(link);
        }
      } catch (error) {
        if (signal.aborted) throw error;
        if (error instanceof SourceAccessError) throw error;
        blockedPages++;
        const reason = error instanceof Error ? error.message : 'خطای ناشناخته دریافت صفحه';
        lastPageError = `${current.hostname}: ${reason}`;
        updateRun(runId, { blockedPages, message: `خطا در دریافت صفحه: ${reason}` });
      }
      const progress = Math.min(96, Math.max(5, Math.round((pagesScanned / project.maxPages) * 100)));
      updateRun(runId, { pagesScanned, leadsFound, duplicatesSkipped, blockedPages, progress, message: `بررسی ${pagesScanned} صفحه • ${leadsFound} سرنخ تازه` });
      const liveConfig = getRateLimitConfig();
      const sourceDelay = liveConfig.perSourceLimits?.[adapter.id]?.intervalMs;
      const baseDelay = sourceDelay ?? Math.max(liveConfig.crawlDelayMs, project.delayMs);
      const jitter = liveConfig.crawlJitterMs > 0 ? Math.floor(Math.random() * (liveConfig.crawlJitterMs + 1)) : 0;
      if (queue.length && pagesScanned < project.maxPages) await wait(baseDelay + jitter, signal);
    }
    if (pagesScanned === 0) throw new Error(lastPageError ? `هیچ صفحه‌ای دریافت نشد — ${lastPageError}` : 'هیچ صفحه‌ای برای بررسی در دسترس نبود');
    if (leadsFound > 0) {
      recordSourceSuccess(adapter.id, { selectorTier: 'primary', itemsFound: leadsFound });
    } else {
      recordSourceFailure(adapter.id, 'در HTML عمومی این منبع شماره‌ای دیده نشد', 'empty-parse');
    }
    updateRun(runId, { status: 'completed', progress: 100, pagesScanned, leadsFound, duplicatesSkipped, blockedPages, finishedAt: new Date().toISOString(), message: leadsFound ? 'خزش با موفقیت تکمیل شد' : 'اجرا کامل شد؛ در HTML عمومی این منبع شماره‌ای دیده نشد' });
  } catch (error) {
    const cancelled = signal.aborted || (error instanceof Error && error.message === 'cancelled');
    if (!cancelled && !(error instanceof ManualSourceError)) {
      recordSourceFailure(project.source, error, 'crawl-error');
    }
    updateRun(runId, { status: cancelled ? 'cancelled' : error instanceof ManualSourceError ? 'skipped' : 'failed', progress: error instanceof ManualSourceError ? 100 : undefined, pagesScanned, leadsFound, duplicatesSkipped, blockedPages, finishedAt: new Date().toISOString(), message: cancelled ? 'اجرا توسط کاربر متوقف شد' : error instanceof Error ? error.message : 'خطای ناشناخته' });
  } finally {
    setProjectStatus(project.id, 'ready');
  }
}
