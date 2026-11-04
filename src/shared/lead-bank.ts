import type { Lead } from './types.js';

/** The same query matches Persian/Arabic text and Persian/Latin phone digits. */
export function bankSearchText(value: string): string {
  return value.toLowerCase().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[\u200c\u200d]/g, ' ').replace(/\s+/g, ' ').trim();
}

export type BankFilters = { search: string; source: string; city: string; category: string; status: string; phoneOnly: boolean; minScore: number; sort: 'latest' | 'score' | 'title' };

export function filterBankLeads(leads: Lead[], filters: BankFilters): Lead[] {
  const terms = bankSearchText(filters.search).split(' ').filter(Boolean);
  return leads.filter(lead => {
    const haystack = bankSearchText(`${lead.title} ${lead.phone} ${lead.city} ${lead.category} ${lead.address ?? ''}`);
    return terms.every(term => haystack.includes(term))
      && (!filters.source || lead.source === filters.source)
      && (!filters.city || lead.city === filters.city)
      && (!filters.category || lead.category === filters.category)
      && (!filters.status || lead.status === filters.status)
      && (!filters.phoneOnly || Boolean(lead.phone?.trim()))
      && lead.score >= filters.minScore;
  }).sort((first, second) => filters.sort === 'score' ? second.score - first.score || second.id - first.id
    : filters.sort === 'title' ? first.title.localeCompare(second.title, 'fa')
    : second.discoveredAt.localeCompare(first.discoveredAt) || second.id - first.id);
}

export function visibleLeadsCsv(leads: Lead[]): string {
  const cell = (value: unknown): string => {
    const text = String(value ?? '');
    const safe = /^[\s\uFEFF]*[=+@-]/.test(text) ? `'${text}` : text;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const header = ['عنوان', 'شماره تماس', 'شهر', 'دسته‌بندی', 'نشانی', 'وب‌سایت', 'توضیحات', 'منبع', 'مبنای ثبت تماس', 'امتیاز', 'وضعیت', 'لینک مرجع', 'تاریخ ثبت', 'زمان تأیید'];
  const rows = leads.map(lead => [lead.title, lead.phone, lead.city, lead.category, lead.address, lead.website, lead.description, lead.source, lead.contactBasis || 'public-html', lead.score, lead.status, lead.url, lead.discoveredAt, lead.verifiedAt]);
  return '\uFEFF' + [header, ...rows].map(row => row.map(cell).join(',')).join('\r\n');
}
