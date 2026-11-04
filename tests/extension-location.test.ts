import {expect,it} from 'vitest';
import {worker} from './helpers/extension-worker.js';
import {iranCities} from '../src/shared/iran-geography.js';

it('passes validated city and district to the content reader before creating any detail queue',async()=>{
  const w=worker();const city=iranCities.find(city=>city.name==='اسکو')!;
  const result=await w.send({action:'search',source:'divar',topic:'کیف',city:`city:${city.id}`,district:'مرکزی',limit:4});
  expect(result.error).toBeUndefined();expect(w.local.pendingSearch.filters).toMatchObject({selectCity:true,cityName:'اسکو',district:'مرکزی'});expect(w.local.captureJob).toBeUndefined();
  w.chrome.tabs.sendMessage.mockResolvedValueOnce({error:'محلهٔ مرکزی پیدا نشد؛ هیچ صفی شروع نشد.'} as any);
  await w.send({action:'ready'},{id:'test',url:'https://divar.ir/s/iran?q=کیف',tab:{id:12}});
  expect(w.chrome.tabs.sendMessage).toHaveBeenCalledWith(12,{command:'search',filters:expect.objectContaining({cityName:'اسکو',district:'مرکزی'})});
  expect(w.local.captureJob).toBeUndefined();expect(w.requests.some(request=>request.path.endsWith('/runs'))).toBe(false);
  expect((await w.send({action:'status'})).result.searchError).toContain('محله');
});
it('does not silently send an unsupported Sheypoor city to the country-wide search',async()=>{
  const w=worker();const city=iranCities.find(city=>city.name==='اسکو')!;
  w.fetch.mockResolvedValueOnce({ok:false,json:async()=>({error:'برای این شهرِ شیپور، لینک جست‌وجوی فیلترشدهٔ خود سایت را وارد کن.'})} as any);
  const result=await w.send({action:'search',source:'sheypoor',topic:'کیف',city:`city:${city.id}`});
  expect(result.error).toContain('لینک');expect(w.chrome.tabs.update).not.toHaveBeenCalled();expect(w.chrome.tabs.create).not.toHaveBeenCalled();
});
it('blocks a second search while its first location is still being prepared',async()=>{
  const w=worker({pendingSearch:{tabId:12,expires:Date.now()+10000}});
  expect((await w.send({action:'search',source:'divar',topic:'کیف',city:'tehran'})).error).toContain('در جریان');
  expect(w.requests).toHaveLength(0);expect(w.chrome.tabs.update).not.toHaveBeenCalled();
});
it('uses an explicit filtered URL unchanged and advertises the compatible filter protocol',async()=>{
  const w=worker();const url='https://divar.ir/s/tehran/punak?q=کیف';
  expect((await w.send({action:'search',source:'divar',topic:'کیف',city:'invalid',url})).error).toBeUndefined();
  expect(w.requests.some(request=>request.path.endsWith('/search-plan'))).toBe(false);
  expect(w.chrome.tabs.update).toHaveBeenCalledWith(12,{url:new URL(url).href,active:true});
  expect((await w.send({action:'status'})).result.capabilities).toContain('location-filters');
});
