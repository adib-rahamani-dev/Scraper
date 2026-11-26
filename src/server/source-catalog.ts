import type { BuiltInSourceId, SourceCatalogItem } from '../shared/types.js';
import { iranCities, locationLabel, resolveIranLocation } from '../shared/iran-geography.js';

export const sourceCatalog: SourceCatalogItem[] = [
  {
    id: 'divar',
    label: 'دیوار',
    description: 'آگهی‌های محلی کالا، خدمات و کسب‌وکار',
    homepage: 'https://divar.ir',
    supportsCity: true,
    access: 'manual-only',
    captureMode: 'browser-metadata',
    capabilityLabel: 'جزئیات آگهی؛ تماس فقط برای آگهی انتخابی',
    searchMethod: 'url',
  },
  {
    id: 'sheypoor',
    label: 'شیپور',
    description: 'بازار آگهی‌های شهری و خدمات محلی',
    homepage: 'https://www.sheypoor.com',
    supportsCity: true,
    access: 'manual-only',
    captureMode: 'browser-metadata',
    capabilityLabel: 'جزئیات آگهی؛ تماس فقط برای آگهی انتخابی',
    searchMethod: 'url',
  },
  {
    id: 'iran-tejarat',
    label: 'ایران تجارت',
    description: 'آگهی‌های تجاری، صنعتی و خدماتی',
    homepage: 'https://iran-tejarat.com',
    supportsCity: false,
    access: 'public-phone',
    captureMode: 'public-html',
    capabilityLabel: 'شمارهٔ HTML عمومی، مشروط به دسترسی و robots.txt',
    searchMethod: 'url',
  },
  {
    id: 'niyazban',
    label: 'نیازبان',
    description: 'آگهی‌های عمومی و نیازمندی‌های ایران',
    homepage: 'https://niyazban.ir',
    supportsCity: false,
    access: 'public-phone',
    captureMode: 'public-html',
    capabilityLabel: 'اطلاعات تماس عمومی، مشروط به دسترسی و robots.txt',
    searchMethod: 'url',
  },
  {
    id: 'google-maps', label: 'Google Maps',
    description: 'جستجوی مکان‌ها و ثبت شمارهٔ عمومی کسب‌وکار انتخاب‌شده',
    homepage: 'https://www.google.com/maps', supportsCity: true, access: 'browser-only',
    captureMode: 'selected-business', capabilityLabel: 'ثبت تماس عمومی مکان انتخاب‌شده؛ بدون خزش انبوه نقشه', searchMethod: 'url',
  },
  {
    id: 'neshan', label: 'نشان',
    description: 'جستجو در نقشهٔ نشان و ثبت تماس عمومی مکان انتخاب‌شده',
    homepage: 'https://neshan.org/maps', supportsCity: false, access: 'browser-only',
    captureMode: 'selected-business', capabilityLabel: 'جستجو در خود نقشه؛ ثبت مکان انتخاب‌شده', searchMethod: 'onsite',
  },
  {
    id: 'balad', label: 'بلد',
    description: 'مشاغل، نشانی و شمارهٔ عمومی مکان‌ها در نقشهٔ بلد',
    homepage: 'https://balad.ir', supportsCity: false, access: 'browser-only',
    captureMode: 'selected-business', capabilityLabel: 'جستجو در خود نقشه؛ ثبت مکان انتخاب‌شده', searchMethod: 'onsite',
  },
  {
    id: 'avval', label: 'کتاب اول',
    description: 'بانک مشاغل و اصناف ایران؛ استخراج دقیق اطلاعات و شمارهٔ عمومی با افزونه',
    homepage: 'https://avval.ir', supportsCity: true, access: 'browser-only',
    captureMode: 'directory-review', capabilityLabel: 'ثبت مستقیم کسب‌وکارهای عمومی از صفحهٔ کتاب اول با افزونه', searchMethod: 'url',
  },
];

export const campaignCities = ['کل ایران', ...iranCities.map(locationLabel)];

export function normalizeTopic(value: unknown): string {
  const topic = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (topic.length < 2) throw new Error('موضوع باید حداقل ۲ نویسه باشد.');
  if (topic.length > 80) throw new Error('موضوع نباید بیشتر از ۸۰ نویسه باشد.');
  return topic;
}

export function normalizeCity(value: unknown): string {
  return resolveIranLocation(value).label;
}

export function buildSourceSearchUrl(source: BuiltInSourceId, topic: string, city = 'کل ایران'): string {
  const cleanTopic = normalizeTopic(topic);
  const place = resolveIranLocation(city);
  if (['divar','sheypoor'].includes(source) && !place.slug) throw new Error('این شهر مسیر تأییدشده ندارد؛ انتخاب‌گر شهرِ دیوار یا لینک جست‌وجوی فیلترشده را استفاده کن.');
  const citySlug = place.slug;
  const query = encodeURIComponent(cleanTopic);
  const location = normalizeCity(city);
  const localTopic = `${cleanTopic}${location === 'کل ایران' ? '' : ` در ${location}`}`;

  switch (source) {
    case 'divar': return `https://divar.ir/s/${citySlug}?q=${query}`;
    case 'sheypoor': return `https://www.sheypoor.com/s/${citySlug}?q=${query}`;
    case 'iran-tejarat': return `https://iran-tejarat.com/k-${encodeURIComponent(cleanTopic.replace(/\s+/g, '-'))}.html`;
    case 'niyazban': return `https://niyazban.ir/search?q=${query}`;
    // Documented Maps URL; opens the official visible search UI without an API key.
    case 'google-maps': return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(localTopic)}`;
    // No undocumented query parameter is invented for these JavaScript maps.
    case 'neshan': return 'https://neshan.org/maps';
    case 'balad': return 'https://balad.ir/';
    case 'avval': return `https://avval.ir/search/${encodeURIComponent(localTopic.replace(/\s+/g, '-'))}`;
  }
}

export function sourceSearchPlan(source:'divar'|'sheypoor',topic:unknown,city:unknown,district:unknown='') {
  const place=resolveIranLocation(city), cleanTopic=normalizeTopic(topic);
  const region=String(district??'').replace(/\s+/g,' ').trim();
  if(region.length>80)throw new Error('نام محله نباید بیشتر از ۸۰ نویسه باشد.');
  if(region&&source!=='divar')throw new Error('فیلتر محله فقط برای دیوار است.');
  if(region&&place.id==='iran')throw new Error('برای محله ابتدا یک شهر انتخاب کن.');
  if(!place.slug&&place.label!==place.name&&source==='divar')throw new Error('این نام شهر در چند استان تکرار شده؛ لینک فیلترشدهٔ دقیق دیوار را وارد کن تا شهر دیگری انتخاب نشود.');
  if(source==='sheypoor'&&!place.slug)throw new Error('برای این شهرِ شیپور، لینک جست‌وجوی فیلترشدهٔ خود سایت را وارد کن؛ جست‌وجوی کل ایران جایگزین نمی‌شود.');
  return {url:buildSourceSearchUrl(source,cleanTopic,place.slug?place.label:'کل ایران'),filters:{cityName:place.name,cityLabel:place.label,province:place.province,selectCity:!place.slug,district:region}};
}
