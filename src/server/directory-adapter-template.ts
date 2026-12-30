import * as cheerio from 'cheerio';
import type { Express } from 'express';
import { extractPhones } from './extractor.js';
import { recordSourceFailure, recordSourceSuccess } from './source-health.js';
import { IRAN_NICHE_PRESETS } from './targeting-routes.js';

export interface DirectoryAdapterConfig {
  id: string;
  labelFa: string;
  allowedHosts: string[];
  minSpacingMs: number;
  maxPerHour: number;
  cardSelector: string;
  titleSelector: string;
  phoneSelector: string;
  addressSelector?: string;
}

export interface ParsedDirectoryEntry {
  source: string;
  title: string;
  phones: string[];
  address: string;
  url: string;
}

/**
 * Reusable safe adapter factory for public business directories.
 * Enforces hard rate-limit floor (>= 30s spacing, <= 20/hr) and health reporting.
 */
export function createDirectoryAdapter(config: DirectoryAdapterConfig) {
  const safeSpacingMs = Math.max(30_000, config.minSpacingMs || 30_000);
  const safeMaxPerHour = Math.max(1, Math.min(20, config.maxPerHour || 20));
  const hostSet = new Set(config.allowedHosts.map((h) => h.replace(/^www\./i, '').toLowerCase()));

  return {
    id: config.id,
    labelFa: config.labelFa,
    rateLimit: { minSpacingMs: safeSpacingMs, maxPerHour: safeMaxPerHour },
    canHandleUrl(rawUrl: string): boolean {
      try {
        const u = new URL(rawUrl);
        return u.protocol === 'https:' && hostSet.has(u.hostname.replace(/^www\./i, '').toLowerCase());
      } catch {
        return false;
      }
    },
    parseHtml(html: string, pageUrl: string): ParsedDirectoryEntry[] {
      const $ = cheerio.load(html);
      const entries: ParsedDirectoryEntry[] = [];
      $(config.cardSelector).each((_, el) => {
        const card = $(el);
        const title = card.find(config.titleSelector).first().text().replace(/\s+/g, ' ').trim().slice(0, 200);
        const phoneText = card.find(config.phoneSelector).map((__, n) => $(n).attr('href') || $(n).text()).get().join(' ');
        const phones = extractPhones(phoneText);
        const address = config.addressSelector ? card.find(config.addressSelector).first().text().replace(/\s+/g, ' ').trim().slice(0, 300) : '';
        if (title && phones.length) {
          entries.push({ source: config.id, title, phones, address, url: pageUrl });
        }
      });
      if (entries.length) recordSourceSuccess(config.id, { selectorTier: 'primary', itemsFound: entries.length });
      else recordSourceFailure(config.id, 'هیچ ردیف معتبری با الگوی دایرکتوری یافت نشد', 'empty-parse');
      return entries;
    },
  };
}

/**
 * Extracts strictly PUBLIC contact metadata from a user-opened Instagram Business page snapshot.
 * Never logs in, never bypasses challenges, never reads private accounts or DMs.
 */
export function extractPublicInstagramBusinessContact(input: {
  handle: string;
  bioText: string;
  externalUrl?: string;
  isBusinessAccount?: boolean;
}): { ok: boolean; reasonFa?: string; contact?: { handle: string; phones: string[]; website: string; email: string; basis: 'public-business' } } {
  if (!input.isBusinessAccount) {
    return {
      ok: false,
      reasonFa: 'فقط صفحات تجاری عمومی (Business Account) مجاز به ثبت هستند؛ حساب‌های شخصی ثبت نمی‌شوند.',
    };
  }
  const handle = String(input.handle ?? '').replace(/^@/, '').replace(/[^A-Za-z0-9._]/g, '').slice(0, 40);
  if (handle.length < 2) return { ok: false, reasonFa: 'نام کاربری معتبر نیست.' };
  const phones = extractPhones(String(input.bioText ?? ''));
  const emailMatch = String(input.bioText ?? '').match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  let website = '';
  try {
    if (input.externalUrl) {
      const u = new URL(input.externalUrl);
      if (u.protocol === 'https:' || u.protocol === 'http:') website = u.toString();
    }
  } catch { /* ignore invalid URL */ }
  return {
    ok: true,
    contact: { handle: `@${handle}`, phones, website, email: emailMatch?.[0] ?? '', basis: 'public-business' },
  };
}

export function suggestNextSourceByNiche(nicheOrKeyword: string, alreadyUsedSources: string[] = []): {
  matchedNiche: string;
  recommended: string[];
  reasonFa: string;
} {
  const q = String(nicheOrKeyword ?? '').toLowerCase();
  const used = new Set(alreadyUsedSources);
  const preset = IRAN_NICHE_PRESETS.find((p) => p.labelFa.toLowerCase().includes(q) || p.category.toLowerCase().includes(q) || p.keywords.some((k) => q.includes(k.toLowerCase())))
    ?? IRAN_NICHE_PRESETS[0]!;
  const remaining = preset.recommendedSources.filter((s) => !used.has(s));
  const recommended = remaining.length ? remaining : preset.recommendedSources;
  return {
    matchedNiche: preset.labelFa,
    recommended,
    reasonFa: `برای صنف «${preset.labelFa}» پیشنهاد بعدی بررسی منبع ${recommended.join(' یا ')} با رعایت کامل سقف ۲۰ درخواست در ساعت است.`,
  };
}

export function installSourceExpansionRoutes(app: Express): void {
  app.get('/api/sources/suggest-next', (req, res) => {
    const niche = String(req.query.niche ?? '');
    const used = typeof req.query.used === 'string' ? req.query.used.split(',').map((s) => s.trim()).filter(Boolean) : [];
    res.json(suggestNextSourceByNiche(niche, used));
  });

  app.post('/api/sources/instagram-business/parse', (req, res) => {
    const b = (req.body ?? {}) as { handle?: string; bioText?: string; externalUrl?: string; isBusinessAccount?: boolean };
    const result = extractPublicInstagramBusinessContact({
      handle: String(b.handle ?? ''),
      bioText: String(b.bioText ?? ''),
      externalUrl: typeof b.externalUrl === 'string' ? b.externalUrl : undefined,
      isBusinessAccount: Boolean(b.isBusinessAccount),
    });
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  });
}
