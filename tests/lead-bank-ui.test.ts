import { describe, expect, it } from 'vitest';
import type { Lead } from '../src/shared/types.js';
import { bankSearchText, filterBankLeads, visibleLeadsCsv, type BankFilters } from '../src/shared/lead-bank.js';

const base: Lead = { id: 1, projectId: 1, source: 'iran-tejarat', title: 'تولیدی کیف', phone: '02112345678', phoneMasked: '021****5678', city: 'تهران', category: 'کیف', url: 'https://example.com/business', score: 75, status: 'new', isBusiness: true, discoveredAt: '2026-10-06T10:00:00Z' };
const filters: BankFilters = { search: '', source: '', city: '', category: '', status: '', phoneOnly: false, minScore: 0, sort: 'latest' };

describe('local lead bank tools', () => {
  it('matches Persian/Arabic variants and Persian phone digits without modifying saved data', () => {
    expect(bankSearchText('توليدي كیف ۰۲۱١٢٣')).toBe('تولیدی کیف 021123');
    expect(filterBankLeads([base], { ...filters, search: 'توليدي ۰۲۱' })).toEqual([base]);
    expect(base.phone).toBe('02112345678');
  });
  it('combines filters, distinguishes missing phones and sorts on a copied list', () => {
    const missing = { ...base, id: 2, phone: '', city: 'قزوین', score: 95, discoveredAt: '2026-10-06T11:00:00Z' };
    const original = [base, missing];
    expect(filterBankLeads(original, { ...filters, phoneOnly: true, city: 'تهران', minScore: 70 })).toEqual([base]);
    expect(filterBankLeads(original, { ...filters, sort: 'score' })[0]?.id).toBe(2);
    expect(original[0]?.id).toBe(1);
    expect(filterBankLeads(original, { ...filters, source: 'sheypoor' })).toEqual([]);
  });
  it('exports exactly the visible rows with full phone, Persian BOM and formula protection', () => {
    const csv = visibleLeadsCsv([{ ...base, title: '  =HYPERLINK("x")' }]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"02112345678"');
    expect(csv).toContain('"\'  =HYPERLINK(""x"")"');
    expect(csv.split('\r\n')).toHaveLength(2);
    expect(visibleLeadsCsv([]).split('\r\n')).toHaveLength(1);
  });
});
