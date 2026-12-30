export type IndustryKey = 'real_estate' | 'clinic' | 'shop' | 'services' | 'b2b';

export interface IndustryTemplate {
  key: string;
  industry: IndustryKey;
  industryLabelFa: string;
  title: string;
  variant: 'A' | 'B';
  body: string;
}

export const SAFE_DAILY_CAPS_BY_MESSENGER: Record<string, number> = {
  whatsapp: 40,
  telegram: 35,
  eitaa: 45,
  bale: 45,
  rubika: 40,
};

export const HARD_MAX_DAILY_CAP = 80;

export const INDUSTRY_OUTREACH_TEMPLATES: IndustryTemplate[] = [
  {
    key: 're_intro_a',
    industry: 'real_estate',
    industryLabelFa: 'املاک و ساختمان',
    title: 'معرفی همکاری املاک (نسخه A)',
    variant: 'A',
    body: 'سلام، آگهی «{{title}}» در {{city}} را دیدم. ما در زمینه تأمین مشتری واقعی/همکاری با دفاتر {{category}} فعال هستیم. اگر مایل بودید نمونه کار را ارسال کنم. (برای لغو پیام: ۰)',
  },
  {
    key: 're_intro_b',
    industry: 'real_estate',
    industryLabelFa: 'املاک و ساختمان',
    title: 'سوال کوتاه همکاری املاک (نسخه B)',
    variant: 'B',
    body: 'درود، مجموعه {{title}} در {{city}} هنوز در بخش {{category}} سفارش جدید می‌پذیرد؟ خوشحال می‌شوم یک پیشنهاد کوتاه همکاری تقدیم کنم. (لغو: ۰)',
  },
  {
    key: 'clinic_intro_a',
    industry: 'clinic',
    industryLabelFa: 'کلینیک و پزشکی',
    title: 'پیشنهاد جذب مراجع کلینیک (نسخه A)',
    variant: 'A',
    body: 'سلام و احترام، اطلاعات عمومی «{{title}}» در {{city}} را مشاهده کردم. راهکار اختصاصی برای نوبت‌دهی و جذب مراجع {{category}} داریم. در صورت تمایل جزئیات را بفرستم. (لغو: ۰)',
  },
  {
    key: 'clinic_intro_b',
    industry: 'clinic',
    industryLabelFa: 'کلینیک و پزشکی',
    title: 'معرفی کوتاه کلینیک (نسخه B)',
    variant: 'B',
    body: 'وقت بخیر، با مدیریت «{{title}}» تماس می‌گیرم. اگر برای افزایش مراجعان {{category}} در {{city}} برنامه دارید، گزارش رایگان بررسی بازار را ارسال کنم؟ (لغو: ۰)',
  },
  {
    key: 'shop_intro_a',
    industry: 'shop',
    industryLabelFa: 'فروشگاه و خرده‌فروشی',
    title: 'همکاری فروشگاهی (نسخه A)',
    variant: 'A',
    body: 'سلام، فروشگاه «{{title}}» در {{city}} را بررسی کردم. امکان همکاری عمده و تأمین سریع برای صنف {{category}} داریم. لیست شرایط را بفرستم؟ (لغو: ۰)',
  },
  {
    key: 'shop_intro_b',
    industry: 'shop',
    industryLabelFa: 'فروشگاه و خرده‌فروشی',
    title: 'معرفی کوتاه محصول (نسخه B)',
    variant: 'B',
    body: 'درود، برای فروشگاه‌های {{category}} در {{city}} پیشنهاد ویژه فصل داریم. اگر برای «{{title}}» جذاب است بفرمایید تا کاتالوگ کوتاه را ارسال کنم. (لغو: ۰)',
  },
  {
    key: 'services_intro_a',
    industry: 'services',
    industryLabelFa: 'خدمات محلی',
    title: 'معرفی همکاری خدمات (نسخه A)',
    variant: 'A',
    body: 'سلام، خدمات «{{title}}» در {{city}} را دیدم. ما در زمینه معرفی مشتری هدفمند برای کسب‌وکارهای {{category}} کمک می‌کنیم. مایل به دریافت جزئیات هستید؟ (لغو: ۰)',
  },
  {
    key: 'services_intro_b',
    industry: 'services',
    industryLabelFa: 'خدمات محلی',
    title: 'پیام کوتاه خدمات (نسخه B)',
    variant: 'B',
    body: 'وقت بخیر، امکان ارسال لیست استعلام‌های واقعی {{category}} در {{city}} برای مجموعه «{{title}}» وجود دارد. اگر موافقید بفرمایید. (لغو: ۰)',
  },
  {
    key: 'b2b_intro_a',
    industry: 'b2b',
    industryLabelFa: 'فروش سازمانی (B2B)',
    title: 'پیشنهاد همکاری B2B (نسخه A)',
    variant: 'A',
    body: 'سلام و احترام، مجموعه «{{title}}» را در حوزه {{category}} ({{city}}) مشاهده کردم. برای تأمین و همکاری سازمانی پیشنهاد مشخصی داریم. در صورت تمایل فایل معرفی کوتاه ارسال شود. (لغو: ۰)',
  },
  {
    key: 'b2b_intro_b',
    industry: 'b2b',
    industryLabelFa: 'فروش سازمانی (B2B)',
    title: 'استعلام همکاری B2B (نسخه B)',
    variant: 'B',
    body: 'درود، مسئول خرید یا توسعهٔ بازار مجموعه «{{title}}» در {{city}} شما هستید؟ یک پیشنهاد همکاری برای صنف {{category}} داریم. (لغو: ۰)',
  },
];

export function tehranHour(now = new Date()): number {
  // Asia/Tehran is permanently UTC+03:30
  const tehranMs = now.getTime() + 3.5 * 3_600_000;
  return new Date(tehranMs).getUTCHours();
}

export function tehranDayOfWeek(now = new Date()): number {
  const tehranMs = now.getTime() + 3.5 * 3_600_000;
  return new Date(tehranMs).getUTCDay();
}

export function isWithinIranWorkingHours(
  now = new Date(),
  options: { startHour?: number; endHour?: number; allowFriday?: boolean } = {},
): { allowed: boolean; tehranHour: number; reasonFa: string } {
  const startHour = options.startHour ?? 9;
  const endHour = options.endHour ?? 20;
  const hour = tehranHour(now);
  const day = tehranDayOfWeek(now);
  if (!options.allowFriday && day === 5) {
    return { allowed: false, tehranHour: hour, reasonFa: 'امروز جمعه است؛ برای احترام به مخاطبان ارسال متوقف است.' };
  }
  if (hour < startHour || hour >= endHour) {
    return {
      allowed: false,
      tehranHour: hour,
      reasonFa: `خارج از ساعات کاری مجاز (${startHour} تا ${endHour} به وقت تهران).`,
    };
  }
  return { allowed: true, tehranHour: hour, reasonFa: 'در بازهٔ ساعات کاری مجاز تهران' };
}

export function resolveSafeDailyCap(platform: string, requested?: number): number {
  const baseCap = SAFE_DAILY_CAPS_BY_MESSENGER[platform] ?? 35;
  if (!Number.isFinite(requested)) return baseCap;
  return Math.max(1, Math.min(Math.min(baseCap, HARD_MAX_DAILY_CAP), Math.trunc(requested!)));
}

export interface BestTimeHint {
  enoughData: boolean;
  sampleSize: number;
  bestHourTehran: number | null;
  bestWindowFa: string;
  hourlyCounts: Record<number, number>;
}

/**
 * Derives best-time-to-message hints purely from the user's own reply history.
 * Never fabricates numbers when fewer than 3 replies exist.
 */
export function computeBestSendTimeHints(replyTimestampsIso: string[]): BestTimeHint {
  const hourlyCounts: Record<number, number> = {};
  let valid = 0;
  for (const iso of replyTimestampsIso) {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) continue;
    const h = tehranHour(new Date(ms));
    hourlyCounts[h] = (hourlyCounts[h] ?? 0) + 1;
    valid++;
  }
  if (valid < 3) {
    return {
      enoughData: false,
      sampleSize: valid,
      bestHourTehran: null,
      bestWindowFa: 'برای پیشنهاد بهترین زمان، حداقل ۳ پاسخ واقعی لازم است.',
      hourlyCounts,
    };
  }
  let bestHour = 10;
  let bestCount = -1;
  for (const [hStr, count] of Object.entries(hourlyCounts)) {
    const h = Number(hStr);
    if (count > bestCount) {
      bestCount = count;
      bestHour = h;
    }
  }
  const endHour = (bestHour + 2) % 24;
  return {
    enoughData: true,
    sampleSize: valid,
    bestHourTehran: bestHour,
    bestWindowFa: `بیشترین نرخ پاسخ شما بین ساعت ${bestHour}:۰۰ تا ${endHour}:۰۰ (تهران) بوده است.`,
    hourlyCounts,
  };
}
