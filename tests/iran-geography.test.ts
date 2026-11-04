import {describe,expect,it} from 'vitest';
import {iranCities,locationLabel,normalizePlace,provinces,resolveIranLocation} from '../src/shared/iran-geography.js';
import {buildSourceSearchUrl,normalizeCity,sourceSearchPlan} from '../src/server/source-catalog.js';

describe('one sourced Iran location catalogue',()=>{
  it('contains all 31 provinces, 1119 unique city identities and valid ancestry',()=>{
    expect(provinces).toHaveLength(31);expect(iranCities).toHaveLength(1119);
    expect(new Set(iranCities.map(city=>city.id)).size).toBe(1119);
    for(const province of provinces)expect(iranCities.some(city=>city.provinceId===province.id)).toBe(true);
    for(const city of iranCities){expect(city.name).not.toContain('Ø');expect(provinces.some(province=>province.id===city.provinceId)).toBe(true);expect(resolveIranLocation(`city:${city.id}`).label).toBe(locationLabel(city));}
  });
  it('normalizes Persian/Arabic glyphs but never falls back to the whole country',()=>{
    expect(normalizePlace('  كرج‌ ')).toBe('کرج');
    expect(normalizeCity('tehran')).toBe('تهران');expect(normalizeCity('قزوين')).toBe('قزوین');
    expect(()=>normalizeCity('city:999999')).toThrow();expect(()=>normalizeCity('شهر اشتباه')).toThrow();
    const duplicate=iranCities.find(city=>iranCities.some(other=>city.id!==other.id&&normalizePlace(city.name)===normalizePlace(other.name)))!;
    expect(duplicate).toBeTruthy();expect(()=>resolveIranLocation(duplicate.name)).toThrow('تکراری');
    expect(resolveIranLocation(locationLabel(duplicate)).id).toBe(`city:${duplicate.id}`);
  });
  it('uses the actual native picker for unknown Divar city routes instead of fabricated slugs',()=>{
    const city=iranCities.find(city=>city.name==='اسکو')!;
    const plan=sourceSearchPlan('divar','کیف',`city:${city.id}`,'مرکزی');
    expect(plan.filters).toMatchObject({selectCity:true,cityName:'اسکو',district:'مرکزی'});
    expect(()=>buildSourceSearchUrl('divar','کیف',`city:${city.id}`)).toThrow('مسیر تأییدشده');
    expect(()=>sourceSearchPlan('sheypoor','کیف',`city:${city.id}`)).toThrow('لینک');
  });
  it('keeps districts separate from keywords and refuses incompatible scopes',()=>{
    const plan=sourceSearchPlan('divar','کیف','tehran','پونک');
    expect(new URL(plan.url).searchParams.get('q')).toBe('کیف');expect(plan.filters).toMatchObject({cityName:'تهران',district:'پونک',selectCity:false});
    expect(()=>sourceSearchPlan('divar','کیف','iran','پونک')).toThrow('ابتدا');
    expect(()=>sourceSearchPlan('sheypoor','کیف','tehran','پونک')).toThrow('فقط');
    const city=iranCities.find(city=>city.name==='اسکو')!;
    expect(decodeURIComponent(buildSourceSearchUrl('google-maps','فروشگاه',`city:${city.id}`))).toContain('اسکو');
  });
});
