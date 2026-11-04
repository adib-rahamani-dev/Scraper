import type { Lead } from '../shared/types.js';
import { filterBankLeads } from '../shared/lead-bank.js';
export function filterExportLeads(leads: Lead[], filters: Record<string, unknown>): Lead[] {
  return filterBankLeads(leads,{
    search:String(filters.search||''),source:String(filters.source||''),city:String(filters.city||''),category:String(filters.category||''),status:String(filters.status||''),
    phoneOnly:filters.phoneOnly==='1',minScore:Math.max(0,Math.min(100,Number(filters.minScore)||0)),
    sort:filters.sort==='score'||filters.sort==='title'?filters.sort:'latest',
  });
}
