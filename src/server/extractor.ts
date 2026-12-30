import * as cheerio from 'cheerio';
import { isBrowserOnlySourceUrl } from './policy.js';
import { inferIranCityFromText, iranPhoneAreaInfo } from '../shared/iran-geography.js';

const persianDigits = '۰۱۲۳۴۵۶۷۸۹';
const arabicDigits = '٠١٢٣٤٥٦٧٨٩';

export function toEnglishDigits(input: string): string {
  return input.replace(/[۰-۹٠-٩]/g, (digit) => {
    const p = persianDigits.indexOf(digit);
    return String(p >= 0 ? p : arabicDigits.indexOf(digit));
  });
}

export function normalizeIranianPhone(raw: string): string | null {
  const normalized = toEnglishDigits(raw).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  if (!normalized || !/^[+\d\s().-]+$/.test(normalized)) return null;
  let digits = normalized.replace(/[^\d+]/g, '');
  if (digits.startsWith('+98')) digits = `0${digits.slice(3)}`;
  else if (digits.startsWith('0098')) digits = `0${digits.slice(4)}`;
  else if (digits.startsWith('98') && digits.length >= 12) digits = `0${digits.slice(2)}`;
  if (/^09\d{9}$/.test(digits)) return digits;
  if (/^0(?:[1-8]\d)\d{8}$/.test(digits)) return digits;
  return null;
}

export function extractPhones(text: string): string[] {
  const normalizedText = toEnglishDigits(text);
  // Numeric boundaries keep long tracking IDs and prices from becoming phones.
  const matches = normalizedText.match(/(?<!\d)(?:(?:\+98|0098|98)[\s\-().]*[1-9]\d(?:[\s\-().]*\d){8}|0[1-9]\d(?:[\s\-().]*\d){8})(?![\s\-().]*\d)/g) ?? [];
  return [...new Set(matches.map(normalizeIranianPhone).filter((phone): phone is string => Boolean(phone)))];
}

import { SELECTOR_REGISTRY_VERSION, SOURCE_SELECTOR_REGISTRY, type SelectorTier } from '../shared/selector-registry.js';

export { SELECTOR_REGISTRY_VERSION };

export type PageData = {
  title: string;
  description: string;
  phones: string[];
  city: string;
  category: string;
  links: URL[];
  isBusiness: boolean;
  email?: string;
  socialLinks?: string[];
  selectorVersion?: string;
  selectorTier?: SelectorTier;
  leadCandidates: Array<{
    title: string;
    description: string;
    phones: string[];
    city: string;
    category: string;
    url: URL;
    isBusiness: boolean;
  }>;
};

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function readJsonLdPublic($: cheerio.CheerioAPI): { phones: string[]; city: string; category: string; email: string } {
  const phones: string[] = [];
  let city = '';
  let category = '';
  let email = '';
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const parsed = JSON.parse($(el).text()) as unknown;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        if (typeof obj.telephone === 'string') phones.push(obj.telephone);
        if (Array.isArray(obj.telephone)) for (const t of obj.telephone) if (typeof t === 'string') phones.push(t);
        if (!email && typeof obj.email === 'string') email = clean(obj.email.replace(/^mailto:/i, ''));
        if (!category && typeof obj['@type'] === 'string' && !/WebSite|WebPage|BreadcrumbList/i.test(obj['@type'])) category = clean(obj['@type']);
        const addr = obj.address as Record<string, unknown> | string | undefined;
        if (!city && addr) {
          if (typeof addr === 'string') city = inferIranCityFromText(addr);
          else if (typeof addr === 'object' && typeof addr.addressLocality === 'string') city = clean(addr.addressLocality);
        }
      }
    } catch { /* ignore invalid JSON-LD */ }
  });
  return { phones, city, category, email };
}

export function extractPage(html: string, pageUrl: URL): PageData {
  const $ = cheerio.load(html);
  const browserOnly = isBrowserOnlySourceUrl(pageUrl);
  const ld = browserOnly ? { phones: [], city: '', category: '', email: '' } : readJsonLdPublic($);

  $('script, style, noscript, svg, template, [hidden], [aria-hidden="true"], [style*="display:none"], [style*="display: none"]').remove();
  const title = clean($('meta[property="og:title"]').attr('content')) || clean($('h1').first().text()) || clean($('title').text()) || 'بدون عنوان';
  const description = clean($('meta[property="og:description"]').attr('content')) || clean($('meta[name="description"]').attr('content'));
  const bodyText = clean($('body').text());
  // Contact evidence, not every digit in a description, comment or page footer.
  const contactRoot = $('main').length ? $('main').first() : $('body');
  const phoneCandidates: string[] = [...ld.phones];
  const socialLinks = new Set<string>();
  let email = ld.email;

  contactRoot.find('a[href^="tel:"]').each((_, element) => {
    if ($(element).closest('footer, aside, [class*="description"], [class*="comment"], [class*="review"]').length) return;
    phoneCandidates.push($(element).attr('href')?.slice(4) ?? '');
  });
  contactRoot.find('a[href^="mailto:"]').each((_, element) => {
    if ($(element).closest('footer, aside').length || email) return;
    const raw = clean($(element).attr('href')?.slice(7).split('?')[0]);
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) email = raw;
  });
  contactRoot.find('a[href*="wa.me/"], a[href*="whatsapp.com/send"]').each((_, element) => {
    if ($(element).closest('footer, aside, [class*="description"], [class*="comment"], [class*="review"]').length) return;
    const href = $(element).attr('href') ?? '';
    const match = href.match(/(?:wa\.me\/|phone=)(\+?98\d{10}|09\d{9}|98\d{10})/);
    if (match?.[1]) phoneCandidates.push(match[1].startsWith('98') ? `+${match[1]}` : match[1]);
    if (href.startsWith('http')) socialLinks.add(href.slice(0, 200));
  });
  contactRoot.find('a[href*="instagram.com/"], a[href*="t.me/"]').each((_, element) => {
    if ($(element).closest('footer, aside').length) return;
    const href = $(element).attr('href') ?? '';
    if (href.startsWith('http')) socialLinks.add(href.slice(0, 200));
  });
  contactRoot.find('[data-phone], [itemprop="telephone"], .phone, .telephone, .contact-phone').each((_, element) => {
    if ($(element).closest('footer, aside, [class*="description"], [class*="comment"], [class*="review"]').length) return;
    phoneCandidates.push($(element).attr('data-phone') ?? $(element).text());
  });
  contactRoot.find('p, li, td, dd, span, strong, b').each((_, element) => {
    if ($(element).closest('footer, aside, [class*="description"], [class*="comment"], [class*="review"]').length) return;
    const value = clean($(element).text());
    if (value.length <= 160 && /^(?:شماره\s*(?:تلفن|تماس|همراه|موبایل)|تلفن(?:\s*همراه|\s*ثابت)?|موبایل|همراه|تماس|واتساپ|phone|telephone|mobile)\s*[:：-]/i.test(value)) {
      phoneCandidates.push(value);
    }
  });
  // Maps/directories are selected-place tools, not generic crawl fallbacks.
  const phones = browserOnly ? [] : extractPhones(phoneCandidates.join(' • '));
  let city = clean($('[data-city], .city, [class*="location"]').first().text()).slice(0, 80) || ld.city;
  if (!city) city = inferIranCityFromText(`${title} ${description}`) || (phones[0] ? iranPhoneAreaInfo(phones[0]).city : '');
  const category = clean($('[data-category], .category, [class*="breadcrumb"] a').last().text()).slice(0, 80) || ld.category;
  const links: URL[] = [];
  $('a[href]').each((_, element) => {
    const href = $(element).attr('href');
    if (!href || href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
    try {
      const link = new URL(href, pageUrl);
      link.hash = '';
      links.push(link);
    } catch { /* malformed links are ignored */ }
  });
  const businessWords = /(شرکت|فروشگاه|تولید|خدمات|نمایندگی|کارگاه|مجموعه|گروه|صنایع|بازرگانی|مهندس|دفتر)/;
  const leadCandidates: PageData['leadCandidates'] = [];
  const host = pageUrl.hostname.replace(/^www\./i, '').toLowerCase();
  const matchedSpec = host.includes('iran-tejarat')
    ? SOURCE_SELECTOR_REGISTRY['iran-tejarat']
    : host.includes('niyazban')
      ? SOURCE_SELECTOR_REGISTRY.niyazban
      : null;
  const primaryCardsSelector = matchedSpec?.cards.primary.join(', ') || 'div.SKNM.RW, div.SKNS.RW, div.AdsItem, [class*="ads-row"]';
  const fallbackCardsSelector = matchedSpec?.cards.fallback.join(', ') || 'article.ad-card, article.listing-card, [data-ad-id], li.ad-item, .ad-box';
  let cardNodes = $(primaryCardsSelector);
  let selectorTier: SelectorTier = cardNodes.length > 0 ? 'primary' : 'none';
  if (!cardNodes.length) {
    cardNodes = $(fallbackCardsSelector);
    if (cardNodes.length > 0) selectorTier = 'fallback';
  }
  cardNodes.each((_, element) => {
    const card = $(element);
    const anchor = card.find('a[href*="/Sch"], a[href*="/Ads"], a[href*="/v/"], a[href*="/ad/"], h2 a, h3 a, a[href]').filter((__, item) => clean($(item).text()).length > 2).first();
    const href = anchor.attr('href');
    const cardTitle = clean(anchor.text());
    const cardText = clean(card.text());
    const cardPhones = browserOnly ? [] : extractPhones(cardText);
    if (!href || !cardTitle || !cardPhones.length) return;
    try {
      const cardCity = clean(card.find('[class*="city"], [class*="City"], [class*="state"], [class*="State"]').first().text()).slice(0, 80) || inferIranCityFromText(cardText) || (cardPhones[0] ? iranPhoneAreaInfo(cardPhones[0]).city : '');
      leadCandidates.push({
        title: cardTitle.slice(0, 240),
        description: cardText.slice(0, 500),
        phones: cardPhones,
        city: cardCity,
        category,
        url: new URL(href, pageUrl),
        isBusiness: businessWords.test(cardText),
      });
    } catch { /* malformed listing URLs are ignored */ }
  });
  if (selectorTier === 'none' && !browserOnly && (phones.length > 0 || (title && title !== 'بدون عنوان'))) {
    selectorTier = $('meta[property="og:title"]').length || ld.phones.length ? 'primary' : 'fallback';
  }
  return {
    title: title.slice(0, 240),
    description: description.slice(0, 500),
    phones,
    city,
    category,
    links,
    isBusiness: businessWords.test(`${title} ${description} ${bodyText.slice(0, 1500)}`),
    email,
    socialLinks: [...socialLinks],
    selectorVersion: SELECTOR_REGISTRY_VERSION,
    selectorTier,
    leadCandidates,
  };
}

export function scoreLead(data: Pick<PageData, 'title' | 'description' | 'city' | 'category' | 'isBusiness'>, keywords: string[], wantedCity: string): number {
  let score = 42;
  if (data.isBusiness) score += 18;
  if (data.description.length > 80) score += 8;
  if (data.category) score += 5;
  if (wantedCity && data.city.includes(wantedCity)) score += 10;
  const haystack = `${data.title} ${data.description}`.toLowerCase();
  score += Math.min(15, keywords.filter((keyword) => haystack.includes(keyword.toLowerCase())).length * 5);
  return Math.min(100, score);
}
