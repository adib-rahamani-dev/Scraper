export type PlanId = 'trial' | 'basic' | 'pro' | 'team';
export type LegacyPlanId = 'standard' | 'enterprise';
export type AnyPlanId = PlanId | LegacyPlanId | 'dev';

export type FeatureFlag =
  | 'scraper'
  | 'extension'
  | 'maps'
  | 'crm'
  | 'outreach'
  | 'export'
  | 'scoring'
  | 'sequences'
  | 'analytics'
  | 'enrichment'
  | 'ai_assist'
  | 'automations'
  | 'competitor_watch'
  | 'integrations'
  | 'multi_workspace'
  | 'team_mode'
  | 'team_roles';

export type PlanDefinition = {
  id: PlanId;
  labelFa: string;
  badgeFa: string;
  taglineFa: string;
  priceDisplay: string;
  exportMaxRows: number | null;
  features: FeatureFlag[];
  highlightsFa: string[];
};

export type PlanEntitlements = {
  plan: PlanId | 'dev';
  labelFa: string;
  priceDisplay: string;
  exportMaxRows: number | null;
  features: FeatureFlag[];
  isTrial: boolean;
  isDev: boolean;
};

export const DEFAULT_TRIAL_DAYS = 7;
export const TRIAL_DAY_OPTIONS = [7, 14] as const;
export const TRIAL_EXPORT_MAX_ROWS = 25;
export const DEFAULT_PRICE_DISPLAY = 'استعلام قیمت / گفتگو با فروش';

export const ALL_FEATURES: FeatureFlag[] = [
  'scraper',
  'extension',
  'maps',
  'crm',
  'outreach',
  'export',
  'scoring',
  'sequences',
  'analytics',
  'enrichment',
  'ai_assist',
  'automations',
  'competitor_watch',
  'integrations',
  'multi_workspace',
  'team_mode',
  'team_roles',
];

export const PLAN_CATALOG: Record<PlanId, PlanDefinition> = {
  trial: {
    id: 'trial',
    labelFa: 'آزمایشی (Trial)',
    badgeFa: '۷ یا ۱۴ روزه',
    taglineFa: 'تجربه کامل جمع‌آوری سرنخ و CRM با خروجی نمونه ۲۵ ردیفی',
    priceDisplay: 'رایگان (دوره آزمایشی)',
    exportMaxRows: TRIAL_EXPORT_MAX_ROWS,
    features: ['scraper', 'extension', 'maps', 'crm', 'outreach', 'export'],
    highlightsFa: [
      'جمع‌آوری سرنخ از همه منابع عمومی با ریت‌لیمیت ایمن',
      'مدیریت سرنخ‌ها و تست استودیو پیام‌رسانی ایمن',
      'خروجی نمونه تا ۲۵ ردیف برای ارزیابی کیفیت داده',
      'امکان ارتقای آنی بدون از دست رفتن داده‌ها',
    ],
  },
  basic: {
    id: 'basic',
    labelFa: 'پایه (Basic)',
    badgeFa: 'پرفروش‌ترین شروع',
    taglineFa: 'همه ابزارهای اصلی کشف مشتری، پیگیری و خروجی نامحدود',
    priceDisplay: DEFAULT_PRICE_DISPLAY,
    exportMaxRows: null,
    features: [
      'scraper',
      'extension',
      'maps',
      'crm',
      'outreach',
      'export',
      'scoring',
      'sequences',
      'analytics',
      'enrichment',
    ],
    highlightsFa: [
      'خروجی نامحدود Excel (XLSX) و CSV',
      'امتیازدهی هوشمند سرنخ‌ها و CRM کامل',
      'دنباله پیام‌رسانی ایمن و گزارش تحلیلی کمپین‌ها',
      'پشتیبانی و به‌روزرسانی‌های امضاشده',
    ],
  },
  pro: {
    id: 'pro',
    labelFa: 'حرفه‌ای (Pro)',
    badgeFa: 'پیشنهاد ویژه فروش',
    taglineFa: 'برای کسب‌وکارهای در حال رشد با هوش مصنوعی، اتوماسیون و رصد رقبا',
    priceDisplay: DEFAULT_PRICE_DISPLAY,
    exportMaxRows: null,
    features: [
      'scraper',
      'extension',
      'maps',
      'crm',
      'outreach',
      'export',
      'scoring',
      'sequences',
      'analytics',
      'enrichment',
      'ai_assist',
      'automations',
      'competitor_watch',
      'integrations',
      'multi_workspace',
    ],
    highlightsFa: [
      'تمام امکانات پلن پایه (Basic)',
      'رصد رقبا و تغییرات بازار (عمومی و ایمن)',
      'دستیار هوش مصنوعی اختیاری (کلید BYO) و اتوماسیون قانون‌محور',
      'وب‌هوک، REST API ایمن و فضای کاری چندشعبه‌ای',
    ],
  },
  team: {
    id: 'team',
    labelFa: 'تیمی (Team)',
    badgeFa: 'مناسب تیم فروش',
    taglineFa: 'همکاری چندکاربره روی یک بانک محلی با نقش‌ها و آمار هر اپراتور',
    priceDisplay: DEFAULT_PRICE_DISPLAY,
    exportMaxRows: null,
    features: [...ALL_FEATURES],
    highlightsFa: [
      'تمام امکانات پلن حرفه‌ای (Pro)',
      'چند کاربر با نقش‌های مدیر، اپراتور و ناظر',
      'تخصیص سرنخ و جلوگیری از پیام تکراری در تیم',
      'آمار عملکرد هر کارشناس فروش و لاگ فعالیت',
    ],
  },
};

export const PLAN_ORDER: PlanId[] = ['trial', 'basic', 'pro', 'team'];

export function normalizePlanId(raw: string | null | undefined): PlanId | 'dev' {
  const clean = String(raw ?? '').trim().toLowerCase();
  if (clean === 'dev') return 'dev';
  if (clean === 'standard' || clean === 'basic') return 'basic';
  if (clean === 'enterprise' || clean === 'team') return 'team';
  if (clean === 'pro') return 'pro';
  return 'trial';
}

export function resolvePlanEntitlements(
  planRaw: string | null | undefined,
  customFeatures?: string[],
): PlanEntitlements {
  const normalized = normalizePlanId(planRaw);
  if (normalized === 'dev') {
    return {
      plan: 'dev',
      labelFa: 'محیط توسعه',
      priceDisplay: 'توسعه محلی',
      exportMaxRows: null,
      features: [...ALL_FEATURES],
      isTrial: false,
      isDev: true,
    };
  }
  const def = PLAN_CATALOG[normalized];
  const validSet = new Set<string>(ALL_FEATURES);
  const customFiltered = Array.isArray(customFeatures)
    ? (customFeatures.filter((f) => validSet.has(f)) as FeatureFlag[])
    : [];
  const merged = new Set<FeatureFlag>([...def.features, ...customFiltered]);
  return {
    plan: def.id,
    labelFa: def.labelFa,
    priceDisplay: def.priceDisplay,
    exportMaxRows: def.exportMaxRows,
    features: [...merged],
    isTrial: def.id === 'trial',
    isDev: false,
  };
}

export function hasFeature(
  entitlements: Pick<PlanEntitlements, 'features'> | null | undefined,
  feature: FeatureFlag,
): boolean {
  if (!entitlements) return false;
  return entitlements.features.includes(feature);
}

export type SalesChannelConfig = {
  brandName: string;
  telegramUrl: string;
  whatsappUrl: string;
  phone: string;
  supportNote: string;
};

export const DEFAULT_SALES_CONFIG: SalesChannelConfig = {
  brandName: 'رادار سرنخ (Lead Radar Studio)',
  telegramUrl: '',
  whatsappUrl: '',
  phone: '',
  supportNote: 'برای استعلام قیمت و دریافت آنی کلید لایسنس، پیام آماده زیر را به تیم فروش ارسال کنید.',
};

export function buildPersianPurchaseMessage(params: {
  intent: 'trial' | 'upgrade' | 'renew';
  plan: PlanId;
  customerName?: string;
  hwidHash?: string;
  hwidCode?: string;
  version?: string;
  trialDays?: 7 | 14;
}): string {
  const planDef = PLAN_CATALOG[params.plan] ?? PLAN_CATALOG.basic;
  const fullHwid = params.hwidHash
    ? params.hwidHash.startsWith('LRHW-')
      ? params.hwidHash
      : `LRHW-${params.hwidHash}`
    : 'نامشخص';
  const shortCode = params.hwidCode || '—';
  const name = (params.customerName || '').trim() || 'مشتری جدید';
  const ver = params.version || '4.0.0';

  const heading =
    params.intent === 'trial'
      ? `درخواست لایسنس آزمایشی ${params.trialDays ?? DEFAULT_TRIAL_DAYS} روزه رایگان رادار سرنخ`
      : params.intent === 'renew'
        ? `درخواست تمدید لایسنس رادار سرنخ — ${planDef.labelFa}`
        : `درخواست خرید / ارتقا رادار سرنخ — ${planDef.labelFa}`;

  return [
    `سلام، ${heading}`,
    `نام / مجموعه: ${name}`,
    `پلن درخواستی: ${planDef.labelFa}`,
    `کد سخت‌افزاری کوتاه: ${shortCode}`,
    `HWID کامل: ${fullHwid}`,
    `نسخه برنامه: ${ver}`,
    'لطفاً شرایط و کلید لایسنس را ارسال بفرمایید.',
  ].join('\n');
}

export function buildSalesChannelLink(baseUrl: string, message: string): string {
  const clean = (baseUrl || '').trim();
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    const encoded = encodeURIComponent(message);
    if (parsed.hostname.includes('wa.me') || parsed.hostname.includes('whatsapp.com')) {
      parsed.searchParams.set('text', message);
      return parsed.toString();
    }
    if (parsed.hostname === 't.me' || parsed.hostname.endsWith('.t.me')) {
      return `${clean.replace(/\/+$/, '')}?text=${encoded}`;
    }
    return `${clean}${clean.includes('?') ? '&' : '?'}text=${encoded}`;
  } catch {
    return '';
  }
}
