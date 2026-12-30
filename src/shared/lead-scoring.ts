import type { Lead } from './types.js';

export type LeadTemperature = 'hot' | 'warm' | 'cold';

export interface ScoreFactor {
  key: 'source' | 'freshness' | 'completeness' | 'fit' | 'duplicateRisk' | 'contactability';
  labelFa: string;
  points: number;
  maxPoints: number;
  reasonFa: string;
}

export interface LeadScoreExplanation {
  leadId: number;
  score: number;
  tier: LeadTemperature;
  tierLabelFa: string;
  summaryFa: string;
  reasonsFa: string[];
  factors: ScoreFactor[];
}

export interface LeadScoringContext {
  wantedCity?: string;
  wantedCategory?: string;
  keywords?: string[];
  duplicateRiskIds?: Set<number>;
  nowMs?: number;
}

const SOURCE_POINTS: Record<string, { points: number; label: string }> = {
  'google-maps': { points: 20, label: 'کسب‌وکار تأییدشدهٔ نقشه گوگل' },
  neshan: { points: 18, label: 'کسب‌وکار عمومی نقشه نشان' },
  balad: { points: 18, label: 'کسب‌وکار عمومی نقشه بلد' },
  avval: { points: 19, label: 'دایرکتوری اصناف کتاب اول' },
  'iran-tejarat': { points: 15, label: 'آگهی تجاری ایران‌تجارت' },
  niyazban: { points: 12, label: 'آگهی عمومی نیازبان' },
  divar: { points: 13, label: 'آگهی شهری دیوار' },
  sheypoor: { points: 12, label: 'آگهی شهری شیپور' },
};

function norm(value: string | undefined): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\s+/g, ' ')
    .trim();
}

export function classifyPhoneKind(phone: string | undefined): 'mobile' | 'landline' | 'none' {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (/^09\d{9}$/.test(digits)) return 'mobile';
  if (/^0[1-8]\d{9}$/.test(digits)) return 'landline';
  return 'none';
}

export function scoreLeadWithExplanation(lead: Lead, ctx: LeadScoringContext = {}): LeadScoreExplanation {
  const nowMs = ctx.nowMs ?? Date.now();
  const factors: ScoreFactor[] = [];
  const reasonsFa: string[] = [];

  // 1. Source quality (max 20)
  const srcMeta = SOURCE_POINTS[lead.source] ?? { points: 10, label: 'منبع عمومی' };
  const srcPts = lead.isBusiness ? srcMeta.points : Math.max(6, srcMeta.points - 4);
  factors.push({
    key: 'source',
    labelFa: 'اعتبار منبع',
    points: srcPts,
    maxPoints: 20,
    reasonFa: lead.isBusiness ? `${srcMeta.label} (هویت کسب‌وکار)` : srcMeta.label,
  });
  if (srcPts >= 15) reasonsFa.push(srcMeta.label);

  // 2. Freshness (max 15)
  const discMs = Date.parse(lead.discoveredAt || '');
  let freshPts = 6;
  let freshReason = 'تاریخ ثبت مشخص نیست';
  if (Number.isFinite(discMs)) {
    const ageDays = Math.max(0, (nowMs - discMs) / 86_400_000);
    if (ageDays <= 1) { freshPts = 15; freshReason = 'تازه ثبت شده (۲۴ ساعت اخیر)'; reasonsFa.push('آگهی بسیار تازه است'); }
    else if (ageDays <= 3) { freshPts = 13; freshReason = 'ثبت‌شده در ۳ روز اخیر'; reasonsFa.push('ثبت‌شده در روزهای اخیر'); }
    else if (ageDays <= 7) { freshPts = 10; freshReason = 'ثبت‌شده در هفتهٔ گذشته'; }
    else if (ageDays <= 30) { freshPts = 6; freshReason = 'ثبت‌شده در ماه گذشته'; }
    else { freshPts = 3; freshReason = 'قدیمی‌تر از ۳۰ روز'; }
  }
  factors.push({ key: 'freshness', labelFa: 'تازگی سرنخ', points: freshPts, maxPoints: 15, reasonFa: freshReason });

  // 3. Completeness (max 25)
  const present: string[] = [];
  let compPts = 0;
  if (norm(lead.title).length >= 3) { compPts += 4; }
  if (norm(lead.city)) { compPts += 4; present.push('شهر'); }
  if (norm(lead.category)) { compPts += 4; present.push('دسته‌بندی'); }
  if (norm(lead.address)) { compPts += 4; present.push('نشانی'); }
  if (norm(lead.website)) { compPts += 4; present.push('وب‌سایت'); }
  if (norm(lead.openingHours)) { compPts += 2; present.push('ساعت کاری'); }
  if (norm(lead.rating)) { compPts += 3; present.push('امتیاز'); }
  if (present.length >= 3) reasonsFa.push(`اطلاعات کامل (${present.slice(0, 3).join('، ')})`);
  factors.push({
    key: 'completeness',
    labelFa: 'تکمیل بودن اطلاعات',
    points: Math.min(25, compPts),
    maxPoints: 25,
    reasonFa: present.length ? `دارای ${present.join('، ')}` : 'اطلاعات پایه فقط شامل عنوان/شماره است',
  });

  // 4. City / category / keyword fit (max 20)
  let fitPts = 0;
  const fitReasons: string[] = [];
  const wantedCity = norm(ctx.wantedCity);
  const wantedCategory = norm(ctx.wantedCategory);
  const hay = norm(`${lead.title} ${lead.description ?? ''} ${lead.category}`);
  if (wantedCity && norm(lead.city).includes(wantedCity)) {
    fitPts += 8;
    fitReasons.push(`تطابق با شهر ${ctx.wantedCity}`);
  } else if (!wantedCity && norm(lead.city)) {
    fitPts += 4;
  }
  if (wantedCategory && norm(lead.category).includes(wantedCategory)) {
    fitPts += 6;
    fitReasons.push(`تطابق با صنف ${ctx.wantedCategory}`);
  } else if (!wantedCategory && norm(lead.category)) {
    fitPts += 3;
  }
  const kwMatches = (ctx.keywords ?? []).filter((k) => norm(k).length >= 2 && hay.includes(norm(k)));
  if (kwMatches.length) {
    fitPts += Math.min(6, kwMatches.length * 3);
    fitReasons.push(`تطابق کلیدواژه: ${kwMatches.slice(0, 2).join('، ')}`);
  }
  if (fitReasons.length) reasonsFa.push(fitReasons[0]!);
  factors.push({
    key: 'fit',
    labelFa: 'تناسب با هدف شما',
    points: Math.min(20, fitPts),
    maxPoints: 20,
    reasonFa: fitReasons.length ? fitReasons.join(' · ') : 'بدون فیلتر هدف اختصاصی',
  });

  // 5. Contactability (max 20)
  const phoneKind = classifyPhoneKind(lead.phone);
  let contactPts = 0;
  let contactReason = 'شماره تماس معتبر ندارد';
  if (phoneKind === 'mobile') {
    contactPts = 20;
    contactReason = 'شماره موبایل مستقیم (مناسب تماس و پیام‌رسان)';
    reasonsFa.push('موبایل مستقیم قابل پیگیری');
  } else if (phoneKind === 'landline') {
    contactPts = 13;
    contactReason = 'تلفن ثابت معتبر کسب‌وکار';
    reasonsFa.push('تلفن ثابت رسمی');
  }
  if (lead.email) {
    contactPts = Math.min(20, contactPts + 2);
  }
  factors.push({ key: 'contactability', labelFa: 'قابلیت تماس', points: contactPts, maxPoints: 20, reasonFa: contactReason });

  // 6. Duplicate risk penalty (up to -15)
  const hasDupRisk = Boolean(ctx.duplicateRiskIds?.has(lead.id));
  const dupPenalty = hasDupRisk ? -15 : 0;
  factors.push({
    key: 'duplicateRisk',
    labelFa: 'ریسک تکراری بودن',
    points: dupPenalty,
    maxPoints: 0,
    reasonFa: hasDupRisk ? 'احتمال تکراری بودن با سرنخ دیگر — قبل از پیام بررسی کنید' : 'یکتا و بدون شباهت مشکوک',
  });

  const rawTotal = factors.reduce((acc, f) => acc + f.points, 0);
  const score = Math.max(0, Math.min(100, Math.round(rawTotal)));
  const tier: LeadTemperature = score >= 75 ? 'hot' : score >= 50 ? 'warm' : 'cold';
  const tierLabelFa = tier === 'hot' ? 'داغ 🔥' : tier === 'warm' ? 'گرم' : 'سرد';
  const summaryFa = reasonsFa.length
    ? `چرا این سرنخ خوبه؟ ${reasonsFa.slice(0, 3).join(' • ')}`
    : 'نیاز به تکمیل اطلاعات یا بررسی دستی پیش از تماس دارد.';

  return { leadId: lead.id, score, tier, tierLabelFa, summaryFa, reasonsFa, factors };
}

export function buildDailyTopDigest(
  leads: Lead[],
  options: LeadScoringContext & { limit?: number; minScore?: number } = {},
): Array<{ lead: Lead; explanation: LeadScoreExplanation }> {
  const limit = Math.max(1, Math.min(100, options.limit ?? 20));
  const minScore = options.minScore ?? 0;
  return leads
    .filter((l) => !l.isDemo && l.status !== 'excluded')
    .map((lead) => ({ lead, explanation: scoreLeadWithExplanation(lead, options) }))
    .filter((item) => item.explanation.score >= minScore)
    .sort((a, b) => b.explanation.score - a.explanation.score || b.lead.discoveredAt.localeCompare(a.lead.discoveredAt))
    .slice(0, limit);
}
