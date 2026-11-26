import data from './iran-geography-data.js';

export const normalizePlace = (value: unknown) => String(value ?? '').normalize('NFKC').replace(/ي/g,'ی').replace(/ك/g,'ک').replace(/[\u200c\s]+/g,' ').trim();
export const provinces = [...data.provinces].sort((a,b)=>a.name.localeCompare(b.name,'fa'));
export const iranCities = data.cities.map(city=>({...city, province:provinces.find(province=>province.id===city.provinceId)!.name})).sort((a,b)=>a.name.localeCompare(b.name,'fa'));
const nameCounts=new Map<string,number>();
for(const city of iranCities){const key=normalizePlace(city.name);nameCounts.set(key,(nameCounts.get(key)||0)+1);}
// Only established routes; English transliterations in the dataset are NOT provider slugs.
export const establishedCitySlugs:Record<string,string> = {
  تهران:'tehran',مشهد:'mashhad',اصفهان:'isfahan',شیراز:'shiraz',کرج:'karaj',تبریز:'tabriz',اهواز:'ahvaz',قم:'qom',رشت:'rasht',ارومیه:'urmia',همدان:'hamedan',کرمان:'kerman',یزد:'yazd',اراک:'arak',قزوین:'qazvin',ساری:'sari',بابل:'babol',آمل:'amol',اردبیل:'ardabil',گرگان:'gorgan',
  'بندرعباس':'bandar-abbas','زاهدان':'zahedan','سنندج':'sanandaj','خرم آباد':'khorramabad','بوشهر':'bushehr','شهرکرد':'shahrekord','ایلام':'ilam','بیرجند':'birjand','بجنورد':'bojnurd','سمنان':'semnan','زنجان':'zanjan','یاسوج':'yasuj','کاشان':'kashan','نیشابور':'neyshabur','سبزوار':'sabzevar','دزفول':'dezful','آبادان':'abadan','اسلامشهر':'islamshahr','شهریار':'shahriar','قائم شهر':'qaem-shahr','بروجرد':'borujerd','شاهرود':'shahrood','کیش':'kish','سیرجان':'sirjan','رفسنجان':'rafsanjan','مراغه':'maragheh','لنگرود':'langarud','لاهیجان':'lahijan','بندر انزلی':'bandar-anzali','چالوس':'chalus','رامسر':'ramsar','نوشهر':'nowshahr',
};
export function locationLabel(city:typeof iranCities[number]):string {
  return (nameCounts.get(normalizePlace(city.name))||0)>1?`${city.name}، ${city.province}`:city.name;
}
export function resolveIranLocation(value:unknown):{name:string;label:string;province:string;slug?:string;id:string} {
  const clean=normalizePlace(value);
  if(!clean||['iran','کل ایران','ایران','همه شهرها'].includes(clean))return {name:'کل ایران',label:'کل ایران',province:'',slug:'iran',id:'iran'};
  const slugName=Object.entries(establishedCitySlugs).find(([,slug])=>slug===clean)?.[0];
  const candidates=iranCities.filter(city=>`city:${city.id}`===clean||normalizePlace(locationLabel(city))===clean||normalizePlace(city.name)===normalizePlace(slugName||clean));
  if(candidates.length!==1)throw new Error(candidates.length?'نام شهر تکراری است؛ شهر و استان را از فهرست انتخاب کن.':'شهر شناخته نشد؛ از فهرست انتخاب کن یا لینک فیلترشدهٔ سایت را وارد کن.');
  const city=candidates[0]!;
  return {id:`city:${city.id}`,name:city.name,label:locationLabel(city),province:city.province,slug:establishedCitySlugs[city.name]};
}

const areaCodes: Record<string, { province: string; city: string }> = {
  '021': { province: 'تهران', city: 'تهران' },
  '026': { province: 'البرز', city: 'کرج' },
  '031': { province: 'اصفهان', city: 'اصفهان' },
  '051': { province: 'خراسان رضوی', city: 'مشهد' },
  '041': { province: 'آذربایجان شرقی', city: 'تبریز' },
  '071': { province: 'فارس', city: 'شیراز' },
  '061': { province: 'خوزستان', city: 'اهواز' },
  '025': { province: 'قم', city: 'قم' },
  '013': { province: 'گیلان', city: 'رشت' },
  '011': { province: 'مازندران', city: 'ساری' },
  '028': { province: 'قزوین', city: 'قزوین' },
  '035': { province: 'یزد', city: 'یزد' },
  '034': { province: 'کرمان', city: 'کرمان' },
  '081': { province: 'همدان', city: 'همدان' },
  '086': { province: 'مرکزی', city: 'اراک' },
  '044': { province: 'آذربایجان غربی', city: 'ارومیه' },
  '045': { province: 'اردبیل', city: 'اردبیل' },
  '017': { province: 'گلستان', city: 'گرگان' },
  '076': { province: 'هرمزگان', city: 'بندرعباس' },
  '077': { province: 'بوشهر', city: 'بوشهر' },
  '083': { province: 'کرمانشاه', city: 'کرمانشاه' },
  '087': { province: 'کردستان', city: 'سنندج' },
  '066': { province: 'لرستان', city: 'خرم‌آباد' },
  '024': { province: 'زنجان', city: 'زنجان' },
  '023': { province: 'سمنان', city: 'سمنان' },
  '054': { province: 'سیستان و بلوچستان', city: 'زاهدان' },
  '056': { province: 'خراسان جنوبی', city: 'بیرجند' },
  '058': { province: 'خراسان شمالی', city: 'بجنورد' },
  '038': { province: 'چهارمحال و بختیاری', city: 'شهرکرد' },
  '074': { province: 'کهگیلویه و بویراحمد', city: 'یاسوج' },
  '084': { province: 'ایلام', city: 'ایلام' },
};

export function iranPhoneAreaInfo(phone: string): { type: 'mobile' | 'landline' | 'unknown'; province: string; city: string; label: string } {
  const digits = String(phone || '').replace(/\D/g, '');
  if (/^09\d{9}$/.test(digits)) return { type: 'mobile', province: '', city: '', label: 'موبایل' };
  if (/^0[1-8]\d{9}$/.test(digits)) {
    const prefix = digits.slice(0, 3);
    const match = areaCodes[prefix];
    return { type: 'landline', province: match?.province ?? '', city: match?.city ?? '', label: match ? `تلفن ثابت ${match.province}` : 'تلفن ثابت' };
  }
  return { type: 'unknown', province: '', city: '', label: 'نامشخص' };
}

const englishCityHints: Array<[RegExp, string]> = [
  [/\btehran\b/i, 'تهران'], [/\bmashhad\b/i, 'مشهد'], [/\bisfahan\b|\besfahan\b/i, 'اصفهان'],
  [/\bshiraz\b/i, 'شیراز'], [/\bkaraj\b/i, 'کرج'], [/\btabriz\b/i, 'تبریز'],
  [/\bahvaz\b|\bahwaz\b/i, 'اهواز'], [/\bqom\b/i, 'قم'], [/\brasht\b/i, 'رشت'],
  [/\bqazvin\b/i, 'قزوین'], [/\byazd\b/i, 'یزد'], [/\bkerman\b/i, 'کرمان'],
  [/\bhamedan\b|\bhamadan\b/i, 'همدان'], [/\burmia\b|\borumiyeh\b/i, 'ارومیه'],
  [/\bsari\b/i, 'ساری'], [/\bgorgan\b/i, 'گرگان'], [/\bardabil\b/i, 'اردبیل'],
  [/\bbandar[\s-]*abbas\b/i, 'بندرعباس'], [/\bkish\b/i, 'کیش'], [/\bsemnan\b/i, 'سمنان'],
  [/\bzanjan\b/i, 'زنجان'], [/\barak\b/i, 'اراک'], [/\bsanandaj\b/i, 'سنندج'],
];

const uniqueCitySearchList = (() => {
  const seen = new Set<string>();
  return iranCities
    .filter(city => (nameCounts.get(normalizePlace(city.name)) || 0) === 1 && city.name.length >= 3)
    .filter(city => { const k = normalizePlace(city.name); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => b.name.length - a.name.length);
})();

const majorCityNames = Object.keys(establishedCitySlugs).sort((a, b) => b.length - a.length);
const streetOrAdminPrefixes = new Set(['خیابان', 'بلوار', 'کوچه', 'میدان', 'چهارراه', 'شهرک', 'جاده', 'محله', 'پاساژ', 'مجتمع', 'برج', 'بزرگراه', 'اتوبان', 'نبش', 'استان', 'پارک', 'بازار']);

/** Infers a verified Iranian city name from an address or title when explicit city is missing. */
export function inferIranCityFromText(text: string): string {
  const norm = normalizePlace(text);
  if (!norm) return '';
  for (const [pattern, name] of englishCityHints) {
    if (pattern.test(text)) return name;
  }
  const tokens = norm.split(/[،,/\-|()\s]+/).filter(Boolean);
  const nonPrefixedTokens = tokens.filter((_t, i) => i === 0 || !streetOrAdminPrefixes.has(tokens[i - 1]!));
  for (const token of nonPrefixedTokens) {
    const major = majorCityNames.find(name => normalizePlace(name) === token);
    if (major) return major;
  }
  for (const name of majorCityNames) {
    const target = normalizePlace(name);
    if (target.length >= 3 && new RegExp(`(?:^|\\s|،|,)${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|\\s|،|,)`).test(norm)) {
      return name;
    }
  }
  for (const token of nonPrefixedTokens) {
    const found = uniqueCitySearchList.find(city => normalizePlace(city.name) === token);
    if (found) return found.name;
  }
  for (const city of uniqueCitySearchList) {
    const target = normalizePlace(city.name);
    if (target.length >= 4 && new RegExp(`(?:^|\\s|،|,)${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|\\s|،|,)`).test(norm)) {
      return city.name;
    }
  }
  return '';
}
