export const SELECTOR_REGISTRY_VERSION = '2026.12.v1';

export type SelectorSourceId =
  | 'divar'
  | 'sheypoor'
  | 'iran-tejarat'
  | 'niyazban'
  | 'google-maps'
  | 'neshan'
  | 'balad'
  | 'avval';

export type SelectorTier = 'primary' | 'fallback' | 'none';

export interface SourceSelectorSpec {
  id: SelectorSourceId;
  label: string;
  version: string;
  kind: 'classifieds' | 'directory-html' | 'business-map' | 'business-directory';
  cards: { primary: string[]; fallback: string[] };
  title: { primary: string[]; fallback: string[] };
  phone: { primary: string[]; fallback: string[] };
  price: { primary: string[]; fallback: string[] };
  description: { primary: string[]; fallback: string[] };
  address: { primary: string[]; fallback: string[] };
  category: { primary: string[]; fallback: string[] };
}

export const SOURCE_SELECTOR_REGISTRY: Record<SelectorSourceId, SourceSelectorSpec> = {
  divar: {
    id: 'divar',
    label: 'دیوار',
    version: SELECTOR_REGISTRY_VERSION,
    kind: 'classifieds',
    cards: {
      primary: ['a[href*="/v/"]'],
      fallback: ['article a[href*="/v/"]', '[data-testid*="post-card"] a'],
    },
    title: {
      primary: ['main h1', '.kt-page-title__title', '.kt-post-card__title'],
      fallback: ['h1', 'h2', '[data-testid*="title"]', '[class*="title"]'],
    },
    phone: {
      primary: ['a[href^="tel:"]', '.post-actions a[href^="tel:"]'],
      fallback: ['[data-testid*="contact"]', '[class*="contact-info"]', '[role="dialog"]'],
    },
    price: {
      primary: ['.kt-unexpandable-row__value'],
      fallback: ['[itemprop="price"]', '[data-testid*="price"]'],
    },
    description: {
      primary: ['.kt-description-row'],
      fallback: ['[data-testid="post-description"]', '[itemprop="description"]'],
    },
    address: {
      primary: ['.kt-info-row__title'],
      fallback: ['[class*="location"]', '[data-testid*="location"]'],
    },
    category: {
      primary: ['.kt-breadcrumbs a'],
      fallback: ['[aria-label="breadcrumb"] a', '[data-testid="breadcrumbs"] a'],
    },
  },
  sheypoor: {
    id: 'sheypoor',
    label: 'شیپور',
    version: SELECTOR_REGISTRY_VERSION,
    kind: 'classifieds',
    cards: {
      primary: ['a[href*="/v/"]'],
      fallback: ['article a[href*="/v/"]', '[data-testid*="ad-card"] a'],
    },
    title: {
      primary: ['main h1', '[data-testid*="title"]'],
      fallback: ['h1', 'h2', '[class*="title"]'],
    },
    phone: {
      primary: ['a[href^="tel:"]', 'span.text-main.cursor-pointer.text-heading-4-bolder'],
      fallback: ['[data-testid*="contact"]', '[class*="contact-modal"]', 'button'],
    },
    price: {
      primary: ['main [data-testid*="price"]', '[itemprop="price"]'],
      fallback: ['[class*="price"]'],
    },
    description: {
      primary: ['[data-testid="post-description"]', '[data-test-id="description"]', '[itemprop="description"]'],
      fallback: ['main section p'],
    },
    address: {
      primary: ['[data-testid*="location"]', '[class*="location"]'],
      fallback: ['main span'],
    },
    category: {
      primary: ['[aria-label="breadcrumb"] a', '[data-testid="breadcrumbs"] a'],
      fallback: ['[class*="breadcrumb"] a'],
    },
  },
  'iran-tejarat': {
    id: 'iran-tejarat',
    label: 'ایران تجارت',
    version: SELECTOR_REGISTRY_VERSION,
    kind: 'directory-html',
    cards: {
      primary: ['div.SKNM.RW', 'div.SKNS.RW'],
      fallback: ['div.AdsItem', '[class*="ads-row"]', 'article.ad-card', 'li.ad-item'],
    },
    title: {
      primary: ['a[href*="/Sch"]', 'a[href*="/Ads"]'],
      fallback: ['meta[property="og:title"]', 'h1', 'h2 a', 'title'],
    },
    phone: {
      primary: ['a[href^="tel:"]', '[itemprop="telephone"]', '[data-phone]'],
      fallback: ['.phone', '.telephone', '.contact-phone'],
    },
    price: {
      primary: ['[itemprop="price"]', '.price'],
      fallback: ['[class*="price"]'],
    },
    description: {
      primary: ['meta[property="og:description"]', 'meta[name="description"]'],
      fallback: ['[itemprop="description"]', '.description', 'main p'],
    },
    address: {
      primary: ['[data-city]', '.city'],
      fallback: ['[class*="city"]', '[class*="state"]', '[class*="location"]'],
    },
    category: {
      primary: ['[data-category]', '.category'],
      fallback: ['[class*="breadcrumb"] a'],
    },
  },
  niyazban: {
    id: 'niyazban',
    label: 'نیازبان',
    version: SELECTOR_REGISTRY_VERSION,
    kind: 'directory-html',
    cards: {
      primary: ['div.AdsItem', '[class*="ads-row"]'],
      fallback: ['article.listing-card', '[data-ad-id]', '.ad-box'],
    },
    title: {
      primary: ['meta[property="og:title"]', 'h1'],
      fallback: ['h2', '.ad-title', 'title'],
    },
    phone: {
      primary: ['a[href^="tel:"]', '[itemprop="telephone"]', '[data-phone]'],
      fallback: ['.phone', '.telephone', '.contact-phone'],
    },
    price: {
      primary: ['[itemprop="price"]', '.price'],
      fallback: ['[class*="price"]'],
    },
    description: {
      primary: ['meta[property="og:description"]', 'meta[name="description"]'],
      fallback: ['[itemprop="description"]', '.ad-description', 'main p'],
    },
    address: {
      primary: ['[data-city]', '.city'],
      fallback: ['[class*="location"]', '[class*="city"]'],
    },
    category: {
      primary: ['[data-category]', '.category'],
      fallback: ['[class*="breadcrumb"] a'],
    },
  },
  'google-maps': {
    id: 'google-maps',
    label: 'Google Maps',
    version: SELECTOR_REGISTRY_VERSION,
    kind: 'business-map',
    cards: {
      primary: ['div[role="feed"] a[href*="/maps/place/"]', 'a.hfpxzc'],
      fallback: ['[role="article"] a[href*="/maps/place/"]', '.Nv2PK a'],
    },
    title: {
      primary: ['[role="main"] h1'],
      fallback: ['h1', '.qBF1Pd'],
    },
    phone: {
      primary: ['a[href^="tel:"]', 'button[data-item-id^="phone"]'],
      fallback: ['[aria-label*="Phone" i]', '[aria-label*="تلفن"]'],
    },
    price: {
      primary: [],
      fallback: [],
    },
    description: {
      primary: [],
      fallback: [],
    },
    address: {
      primary: ['[data-item-id="address"] .Io6YTe', '[aria-label*="Address" i]'],
      fallback: ['[itemprop="streetAddress"]', '[aria-label*="نشانی"]', '[aria-label*="آدرس"]'],
    },
    category: {
      primary: ['button[jsaction*="category"]', 'button.DkEaL'],
      fallback: ['[data-business-category]', '[class*="category"]'],
    },
  },
  neshan: {
    id: 'neshan',
    label: 'نشان',
    version: SELECTOR_REGISTRY_VERSION,
    kind: 'business-map',
    cards: {
      primary: ['a[href*="/maps/places/"]'],
      fallback: ['article a[href*="/maps/places/"]', '[class*="result"] a'],
    },
    title: {
      primary: ['[role="main"] h1', 'main h1'],
      fallback: ['h1', '[class*="title"]'],
    },
    phone: {
      primary: ['a[href^="tel:"]', '[data-contact-label]'],
      fallback: ['button[aria-label*="تلفن"]', 'dt'],
    },
    price: {
      primary: [],
      fallback: [],
    },
    description: {
      primary: [],
      fallback: [],
    },
    address: {
      primary: ['[itemprop="streetAddress"]', '[aria-label*="آدرس"]'],
      fallback: ['[aria-label*="نشانی"]', 'dt'],
    },
    category: {
      primary: ['[data-business-category]'],
      fallback: ['[class*="category"]'],
    },
  },
  balad: {
    id: 'balad',
    label: 'بلد',
    version: SELECTOR_REGISTRY_VERSION,
    kind: 'business-map',
    cards: {
      primary: ['a[href*="/p/"]'],
      fallback: ['article a[href*="/p/"]', '[class*="card"] a[href*="/p/"]'],
    },
    title: {
      primary: ['[role="main"] h1', 'main h1'],
      fallback: ['h1', '[class*="title"]'],
    },
    phone: {
      primary: ['a[href^="tel:"]', '[data-contact-label]'],
      fallback: ['button[aria-label*="تلفن"]', 'button[aria-label*="شماره"]'],
    },
    price: {
      primary: [],
      fallback: [],
    },
    description: {
      primary: [],
      fallback: [],
    },
    address: {
      primary: ['[itemprop="streetAddress"]', '[aria-label*="آدرس"]'],
      fallback: ['[aria-label*="نشانی"]', '[itemprop="address"]'],
    },
    category: {
      primary: ['[data-business-category]'],
      fallback: ['[class*="category"]'],
    },
  },
  avval: {
    id: 'avval',
    label: 'کتاب اول',
    version: SELECTOR_REGISTRY_VERSION,
    kind: 'business-directory',
    cards: {
      primary: ['article a[href]', '.result a[href]'],
      fallback: ['[class*="card"] a[href]', 'main a[href]'],
    },
    title: {
      primary: ['main h1', 'article h1'],
      fallback: ['h1', '[class*="title"]'],
    },
    phone: {
      primary: ['a[href^="tel:"]', '[itemprop="telephone"]'],
      fallback: ['[data-contact-label]', 'dt', '[aria-label*="تلفن"]'],
    },
    price: {
      primary: [],
      fallback: [],
    },
    description: {
      primary: ['[itemprop="description"]'],
      fallback: ['meta[name="description"]'],
    },
    address: {
      primary: ['[itemprop="streetAddress"]', '[itemprop="address"]'],
      fallback: ['[aria-label*="آدرس"]', '[aria-label*="نشانی"]'],
    },
    category: {
      primary: ['[data-business-category]', '[class*="category"]'],
      fallback: ['[aria-label="breadcrumb"] a'],
    },
  },
};

export const ALL_SELECTOR_SOURCE_IDS = Object.keys(SOURCE_SELECTOR_REGISTRY) as SelectorSourceId[];

export function isSelectorSourceId(value: unknown): value is SelectorSourceId {
  return typeof value === 'string' && value in SOURCE_SELECTOR_REGISTRY;
}

/**
 * Redacts phone numbers (Persian/Arabic/Latin digits, +98/0098/0 prefixes),
 * emails, bearer/API tokens, cookie strings, and long secret-like strings
 * from diagnostic messages before storing or exporting them.
 */
export function redactDiagnosticText(input: unknown, maxLength = 320): string {
  const raw = String(input ?? '').slice(0, Math.max(2000, maxLength));
  const cleaned = raw
    // Bearer / API keys / tokens
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/=]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:x-api-key|api[_-]?key|token|secret|password|authorization|cookie)\s*[:=]\s*["']?[^\s"',;]{4,}/gi, (match) => {
      const key = match.split(/[:=]/)[0] ?? 'secret';
      return `${key}=[REDACTED]`;
    })
    .replace(/\b(?:sk|pk|lr|ghp|gho|vercel)_[A-Za-z0-9_-]{12,}\b/gi, '[TOKEN_REDACTED]')
    // Emails
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL_REDACTED]')
    // Phone numbers (Persian, Arabic, and ASCII digits)
    .replace(
      /(?<![0-9۰-۹٠-٩])(?:(?:\+98|0098|98|0|۰|٠)[\s\-().]*[1-9۱-۹١-٩][0-9۰-۹٠-٩](?:[\s\-().]*[0-9۰-۹٠-٩]){8})(?![0-9۰-۹٠-٩])/g,
      '[PHONE_REDACTED]',
    )
    // Also catch bare 10-digit Iranian mobile starting with 9
    .replace(
      /(?<![0-9۰-۹٠-٩])[9۹٩][0-9۰-۹٠-٩](?:[\s\-().]*[0-9۰-۹٠-٩]){8}(?![0-9۰-۹٠-٩])/g,
      '[PHONE_REDACTED]',
    )
    // Query tokens in URLs
    .replace(/([?&](?:token|key|apiKey|api_key|secret|sig|signature|code)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, maxLength);
}
