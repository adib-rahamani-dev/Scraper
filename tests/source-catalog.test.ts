import { describe, expect, it } from 'vitest';
import { buildSourceSearchUrl, normalizeCity, normalizeTopic, sourceCatalog } from '../src/server/source-catalog.js';
import { resolveAdapter } from '../src/server/adapters.js';

describe('Iranian source catalog', () => {
  it('labels crawler sources separately from selected-place and directory tools', () => {
    expect(sourceCatalog.map((source) => source.id)).toEqual(['divar', 'sheypoor', 'iran-tejarat', 'niyazban', 'google-maps', 'neshan', 'balad', 'avval']);
    expect(sourceCatalog.filter(source => source.captureMode === 'public-html').map(source => source.id)).toEqual(['iran-tejarat', 'niyazban']);
    for (const id of ['google-maps', 'neshan', 'balad']) expect(sourceCatalog.find(source => source.id === id)).toMatchObject({ access: 'browser-only', captureMode: 'selected-business' });
  });

  it('builds the verified search routes', () => {
    expect(buildSourceSearchUrl('divar', 'کابینت', 'تهران')).toContain('/s/tehran?q=');
    expect(buildSourceSearchUrl('sheypoor', 'کابینت', 'مشهد')).toContain('/s/mashhad?q=');
    expect(buildSourceSearchUrl('iran-tejarat', 'دستگاه صنعتی')).toContain('/k-');
    expect(buildSourceSearchUrl('niyazban', 'طراحی سایت')).toContain('/search?q=');
    const maps = new URL(buildSourceSearchUrl('google-maps', 'فروشگاه کیف', 'تهران'));
    expect(maps.hostname).toBe('www.google.com');
    expect(maps.searchParams.get('api')).toBe('1');
    expect(maps.searchParams.get('query')).toBe('فروشگاه کیف در تهران');
    expect(buildSourceSearchUrl('neshan', 'کیف', 'تهران')).toBe('https://neshan.org/maps');
    expect(buildSourceSearchUrl('balad', 'کیف', 'تهران')).toBe('https://balad.ir/');
    expect(buildSourceSearchUrl('avval', 'کیف', 'تهران')).toContain('/search/');
  });

  it('keeps the one-field workflow safe and predictable', () => {
    expect(normalizeTopic('  طراحی   سایت ')).toBe('طراحی سایت');
    expect(() => normalizeCity('شهر ناشناخته')).toThrow('شهر شناخته نشد');
    expect(() => normalizeTopic('')).toThrow();
  });

  it('recognizes the actual Iran Tejarat host and never crawls map providers', () => {
    expect(resolveAdapter(new URL('https://iran-tejarat.com/k-کیف.html'), 'auto').id).toBe('iran-tejarat');
    for (const value of ['https://www.google.com/maps/place/example', 'https://neshan.org/maps', 'https://balad.ir/p/example', 'https://avval.ir/search/کیف']) {
      const adapter = resolveAdapter(new URL(value), 'auto');
      expect(adapter.id).not.toBe('generic');
      expect(adapter.shouldFollow(new URL(value))).toBe(false);
      expect(adapter.isLikelyDetail(new URL(value))).toBe(false);
    }
  });
});
