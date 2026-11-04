import data from './iran-geography-data.js';

export const normalizePlace = (value: unknown) => String(value ?? '').normalize('NFKC').replace(/ي/g,'ی').replace(/ك/g,'ک').replace(/[\u200c\s]+/g,' ').trim();
export const provinces = [...data.provinces].sort((a,b)=>a.name.localeCompare(b.name,'fa'));
export const iranCities = data.cities.map(city=>({...city, province:provinces.find(province=>province.id===city.provinceId)!.name})).sort((a,b)=>a.name.localeCompare(b.name,'fa'));
const nameCounts=new Map<string,number>();
for(const city of iranCities){const key=normalizePlace(city.name);nameCounts.set(key,(nameCounts.get(key)||0)+1);}
// Only established routes; English transliterations in the dataset are NOT provider slugs.
export const establishedCitySlugs:Record<string,string> = {
  تهران:'tehran',مشهد:'mashhad',اصفهان:'isfahan',شیراز:'shiraz',کرج:'karaj',تبریز:'tabriz',اهواز:'ahvaz',قم:'qom',رشت:'rasht',ارومیه:'urmia',همدان:'hamedan',کرمان:'kerman',یزد:'yazd',اراک:'arak',قزوین:'qazvin',ساری:'sari',بابل:'babol',آمل:'amol',اردبیل:'ardabil',گرگان:'gorgan',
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
