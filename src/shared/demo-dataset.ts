export type OnboardingGoal = 'find-customers' | 'find-suppliers' | 'competitor-watch';

export type GoalMeta = {
  id: OnboardingGoal;
  labelFa: string;
  descriptionFa: string;
  suggestedTemplate: string;
};

export const ONBOARDING_GOALS: GoalMeta[] = [
  {
    id: 'find-customers',
    labelFa: 'پیداکردن مشتری جدید',
    descriptionFa: 'کسب‌وکارهایی که به محصول یا خدمت شما نیاز دارند.',
    suggestedTemplate: 'سلام {نام} عزیز 🌟\nاطلاعات کسب‌وکار شما در {شهر} ({دسته}) را مشاهده کردم.\nاگر مایل هستید، معرفی کوتاه و شرایط همکاری را همین‌جا ارسال کنم.',
  },
  {
    id: 'find-suppliers',
    labelFa: 'تأمین‌کنندگان و همکاران صنفی',
    descriptionFa: 'شناسایی عمده‌فروشان، تولیدی‌ها و شرکای کاری.',
    suggestedTemplate: 'سلام همکار گرامی،\nفعالیت {نام} در {شهر} ({دسته}) را دیدیم. برای استعلام قیمت عمده و همکاری مستقیم خوشحال می‌شویم در ارتباط باشیم.',
  },
  {
    id: 'competitor-watch',
    labelFa: 'رصد رقبا و قیمت‌های بازار',
    descriptionFa: 'بررسی پیشنهادها، موقعیت مکانی و کیفیت حضور رقبا در شهر شما.',
    suggestedTemplate: 'سلام وقت بخیر،\nما در حال بررسی همکاری‌های صنفی در حوزه {دسته} شهر {شهر} هستیم. در صورت تمایل خوشحال می‌شویم ارتباط داشته باشیم.',
  },
];

export type DemoLeadSeed = {
  title: string;
  phone: string;
  city: string;
  category: string;
  source: string;
  url: string;
  score: number;
  note: string;
};

/**
 * Strictly synthetic non-dialable reserved numbers for safe demo previews.
 * Outreach workers explicitly refuse to message any 090000010xx number or is_demo row.
 */
export function isSyntheticDemoPhone(phone: string | null | undefined): boolean {
  const digits = String(phone ?? '').replace(/\D+/g, '');
  return /^(?:090000010\d\d|021000010\d\d)$/.test(digits);
}

export function buildDemoLeads(city: string, category: string, goal: OnboardingGoal): DemoLeadSeed[] {
  const safeCity = city.trim() || 'تهران';
  const safeCat = category.trim() || 'خدمات تجاری';
  const goalTag =
    goal === 'find-suppliers'
      ? 'تأمین‌کننده نمونه'
      : goal === 'competitor-watch'
        ? 'رقیب نمونه'
        : 'مشتری بالقوه نمونه';

  const names = [
    `[نمونه دمو] مجموعه ${safeCat} پارس`,
    `[نمونه دمو] فروشگاه تخصصی آریا ${safeCat}`,
    `[نمونه دمو] دفتر مرکزی ${safeCat} سپهر`,
    `[نمونه دمو] گالری و خدمات ${safeCat} بهار`,
    `[نمونه دمو] گروه بازرگانی ${safeCat} نگین`,
    `[نمونه دمو] مرکز پخش ${safeCat} البرز`,
    `[نمونه دمو] کلینیک و مشاوره ${safeCat} مهر`,
    `[نمونه دمو] شرکت توسعه ${safeCat} آفتاب`,
    `[نمونه دمو] نمایندگی رسمی ${safeCat} فردا`,
    `[نمونه دمو] واحد صنفی ${safeCat} ایرانا`,
  ];

  const phones = [
    '09000001001',
    '02100001001',
    '09000001002',
    '02100001002',
    '09000001003',
    '02100001003',
    '09000001004',
    '02100001004',
    '09000001005',
    '02100001005',
  ];

  const sources = ['google-maps', 'neshan', 'balad', 'avval', 'iran-tejarat'];

  return names.map((title, idx) => ({
    title,
    phone: phones[idx]!,
    city: safeCity,
    category: safeCat,
    source: sources[idx % sources.length]!,
    url: `https://demo.leadradar.local/business/${idx + 1}`,
    score: 94 - idx * 3,
    note: `${goalTag} — داده نمایشی بدون شماره واقعی؛ قبل از خروجی نهایی با یک کلیک قابل حذف است.`,
  }));
}
