export type MessengerPlatform = 'whatsapp' | 'telegram' | 'eitaa' | 'bale' | 'rubika';

export type MessengerMeta = {
  id: MessengerPlatform;
  label: string;
  englishLabel: string;
  url: string;
  accent: string;
  loginHint: string;
  notes: string;
};

export const MESSENGER_PLATFORMS: MessengerMeta[] = [
  {
    id: 'whatsapp',
    label: 'واتساپ وب',
    englishLabel: 'WhatsApp Web',
    url: 'https://web.whatsapp.com/',
    accent: '#25D366',
    loginHint: 'QR کد را با موبایل واتساپ اسکن کنید',
    notes: 'ارسال مستقیم با لینک رسمی wa.me و تشخیص خودکار شماره‌های فاقد واتساپ.',
  },
  {
    id: 'telegram',
    label: 'تلگرام وب',
    englishLabel: 'Telegram Web',
    url: 'https://web.telegram.org/k/',
    accent: '#2AABEE',
    loginHint: 'با QR کد یا شماره موبایل وارد نسخه WebK شوید',
    notes: 'جست‌وجو و افزودن خودکار مخاطب با پیش‌شماره +۹۸ و ارسال پیام شخصی‌سازی‌شده.',
  },
  {
    id: 'eitaa',
    label: 'ایتا وب',
    englishLabel: 'Eitaa Web',
    url: 'https://web.eitaa.com/',
    accent: '#F97316',
    loginHint: 'کد ورود پیامکی ایتا را در پنجره مرورگر وارد کنید',
    notes: 'مناسب کسب‌وکارهای داخلی؛ جست‌وجوی شماره و ارسال مستقیم در پیام‌رسان ایتا.',
  },
  {
    id: 'bale',
    label: 'بله وب',
    englishLabel: 'Bale Web',
    url: 'https://web.bale.ai/',
    accent: '#10B981',
    loginHint: 'با شماره موبایل وارد نسخه وب پیام‌رسان بله شوید',
    notes: 'ارسال پیام معرفی محصول/خدمت به مخاطبان داخلی در بله وب.',
  },
  {
    id: 'rubika',
    label: 'روبیکا وب',
    englishLabel: 'Rubika Web',
    url: 'https://web.rubika.ir/',
    accent: '#EC4899',
    loginHint: 'ورود یک‌باره با کد پیامکی در روبیکا وب',
    notes: 'ارسال نوبتی پیام با تاخیر انسانی برای پیگیری سرنخ‌ها در روبیکا.',
  },
];

export type OutreachRecipientInput = {
  leadId?: number | null;
  phone: string;
  title?: string;
  city?: string;
  category?: string;
  source?: string;
};

export type OutreachTemplate = {
  id: number;
  name: string;
  platform: MessengerPlatform | 'all';
  body: string;
  createdAt: string;
  updatedAt: string;
};

export type OutreachCampaign = {
  id: number;
  name: string;
  platform: MessengerPlatform;
  templateBody: string;
  status: 'draft' | 'running' | 'paused' | 'completed' | 'cancelled' | 'failed';
  totalCount: number;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  minDelayMs: number;
  maxDelayMs: number;
  batchSize: number;
  batchPauseMs: number;
  dailyLimit: number;
  lastMessage: string;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
};

export type OutreachItem = {
  id: number;
  campaignId: number;
  leadId: number | null;
  phone: string;
  title: string;
  city: string;
  category: string;
  source: string;
  renderedText: string;
  status: 'pending' | 'sending' | 'sent' | 'not_registered' | 'failed' | 'skipped';
  errorMessage: string;
  sentAt: string | null;
  createdAt: string;
  approvedByHuman?: boolean;
  approvedAt?: string | null;
};

export type BlacklistEntry = {
  phone: string;
  reason: string;
  source: string;
  createdAt: string;
};

export const DEFAULT_OUTREACH_TEMPLATES: Array<{ name: string; platform: MessengerPlatform | 'all'; body: string }> = [
  {
    name: 'معرفی حرفه‌ای B2B',
    platform: 'all',
    body: '{سلام|درود|وقت بخیر} {نام} عزیز 🌟\nاطلاعات کسب‌وکار شما در {شهر} ({دسته}) رو مشاهده کردم.\nبرای همکاری و ارسال کاتالوگ/تعرفه جدید در خدمتتون هستیم. اگر مایل هستید همین‌جا پیام بدید تا جزئیات رو براتون ارسال کنم.',
  },
  {
    name: 'پیگیری آگهی و ارائه خدمات',
    platform: 'all',
    body: '{سلام|وقت بخیر} همکار گرامی،\nآگهی شما در بخش «{دسته}» شهر {شهر} را دیدم. ما در زمینه تأمین مستقیم و خدمات تخصصی این حوزه با شرایط ویژه همکاری می‌کنیم.\nدر صورت تمایل شماره یا زمان مناسب تماس رو بفرمایید.',
  },
  {
    name: 'ارسال سریع کاتالوگ واتساپ',
    platform: 'whatsapp',
    body: '{سلام و وقت بخیر|درود فراوان} {نام} گرامی 🌿\nبا توجه به فعالیت ارزشمند شما در {شهر}، فایل معرفی و لیست قیمت همکاری جدیدمون رو آماده کردیم.\nآیا تمایل دارید براتون ارسال کنم؟',
  },
  {
    name: 'پیام کوتاه ایتا و بله',
    platform: 'eitaa',
    body: '{سلام|با احترام} {نام} عزیز\nجهت معرفی خدمات و پیشنهاد همکاری ویژه برای همکاران محترم در {شهر} مزاحم شدم.\nخوشحال میشم در صورت نیاز پیام بدید.',
  },
];

export function normalizeIranMobile(input: string): string | null {
  const persianDigits = input
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[^\d+]/g, '');

  let digits = persianDigits.replace(/^\+/, '');
  if (digits.startsWith('0098')) digits = '98' + digits.slice(4);
  if (digits.startsWith('98') && digits.length === 12) digits = '0' + digits.slice(2);
  if (digits.startsWith('9') && digits.length === 10) digits = '0' + digits;

  if (/^09\d{9}$/.test(digits)) return digits;
  return null;
}

export function toInternational98(mobile: string): string {
  const norm = normalizeIranMobile(mobile);
  if (!norm) throw new Error('شماره موبایل ایرانی معتبر نیست.');
  return `98${norm.slice(1)}`;
}

export function resolveSpintax(text: string, pickRandom = Math.random): string {
  let result = text;
  let guard = 0;
  const pattern = /\{([^{}]+)\}/g;
  while (guard++ < 10) {
    let changed = false;
    result = result.replace(pattern, (full, inner: string) => {
      if (!inner.includes('|')) return full;
      changed = true;
      const options = inner.split('|').map((s) => s.trim()).filter(Boolean);
      if (!options.length) return '';
      const idx = Math.min(options.length - 1, Math.floor(pickRandom() * options.length));
      return options[idx] ?? options[0]!;
    });
    if (!changed) break;
  }
  return result;
}

export function renderOutreachMessage(
  template: string,
  recipient: { title?: string; city?: string; category?: string; phone?: string; source?: string },
  pickRandom = Math.random,
): string {
  const safeName = (recipient.title || '').trim() || 'همکار گرامی';
  const safeCity = (recipient.city || '').trim() || 'ایران';
  const safeCategory = (recipient.category || '').trim() || 'کسب‌وکار';
  const safePhone = (recipient.phone || '').trim();
  const safeSource = (recipient.source || '').trim() || 'رادار لید';

  const spinned = resolveSpintax(template, pickRandom);
  const tokens: Record<string, string> = {
    نام: safeName, عنوان: safeName, name: safeName, title: safeName,
    شهر: safeCity, city: safeCity,
    دسته: safeCategory, 'دسته‌بندی': safeCategory, category: safeCategory,
    شماره: safePhone, تلفن: safePhone, phone: safePhone,
    منبع: safeSource, source: safeSource,
  };
  return spinned
    .replace(/\{(نام|عنوان|name|title|شهر|city|دسته|دسته‌بندی|category|شماره|تلفن|phone|منبع|source)\}/gi, (match, key: string) => {
      const value = tokens[key] ?? tokens[key.toLowerCase()];
      return value !== undefined ? value : match;
    })
    .trim();
}

export function parseRecipientInput(rawText: string): OutreachRecipientInput[] {
  const seen = new Set<string>();
  const results: OutreachRecipientInput[] = [];
  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = line.split(/[,\t;|،]+/).map((c) => c.trim()).filter(Boolean);
    let phone: string | null = null;
    const meta: string[] = [];
    for (const col of cols) {
      const candidate = normalizeIranMobile(col);
      if (!phone && candidate) phone = candidate;
      else meta.push(col);
    }
    if (!phone || seen.has(phone)) continue;
    seen.add(phone);
    results.push({
      phone,
      title: meta[0] || `مخاطب ${phone}`,
      city: meta[1] || '',
      category: meta[2] || '',
      source: 'manual-import',
    });
  }
  return results;
}
