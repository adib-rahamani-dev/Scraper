import { expect,it } from 'vitest';
import {filterExportLeads} from '../src/server/lead-query.js';
import {filterBankLeads} from '../src/shared/lead-bank.js';
import type {Lead} from '../src/shared/types.js';
it('uses exactly the same filters/order for visible lead bank and XLSX, including Arabic phones and split Persian terms',()=>{
  const leads:Lead[]=[{id:1,projectId:1,title:'تولیدی کیف',phone:'09123456789',phoneMasked:'',city:'تهران',category:'کیف',source:'balad',url:'https://balad.ir/p/test',score:85,status:'new',isBusiness:true,discoveredAt:'2026-10-06T00:00:00Z',address:'سعادت آباد'},{id:2,projectId:1,title:'کیف نمونه',phone:'',phoneMasked:'',city:'تهران',category:'کیف',source:'neshan',url:'https://neshan.org/maps/places/test',score:60,status:'new',isBusiness:true,discoveredAt:'2026-10-06T00:00:00Z'}];
  const filters={search:'توليدي ٠٩١٢',source:'balad',city:'تهران',category:'کیف',status:'new',phoneOnly:true,minScore:70,sort:'score' as const};
  const query={...filters,phoneOnly:'1',minScore:'70'};
  expect(filterExportLeads(leads,query)).toEqual(filterBankLeads(leads,filters));expect(filterExportLeads(leads,query)).toHaveLength(1);
});
