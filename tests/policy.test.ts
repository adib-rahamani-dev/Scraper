import { describe, expect, it } from 'vitest';
import { canonicalBusinessUrl, isBrowserOnlySourceUrl, isSafeCrawlPath, isSameSite, validatePublicUrl } from '../src/server/policy.js';

describe('crawl URL policy', () => {
  it('accepts normal public HTTP(S) targets', () => {
    expect(validatePublicUrl('https://divar.ir/s/tehran').hostname).toBe('divar.ir');
    expect(validatePublicUrl('http://example.com/list#top').hash).toBe('');
  });

  it('blocks local/private targets and credential URLs', () => {
    for (const value of ['http://localhost/a', 'http://127.0.0.1/a', 'http://192.168.1.4/a', 'ftp://example.com/a', 'https://user:pass@example.com']) {
      expect(() => validatePublicUrl(value)).toThrow();
    }
  });

  it('keeps traversal on the same site and away from stateful paths', () => {
    expect(isSameSite(new URL('https://www.example.com/a'), new URL('https://example.com/b'))).toBe(true);
    expect(isSameSite(new URL('https://evil.example/a'), new URL('https://example.com/b'))).toBe(false);
    expect(isSafeCrawlPath(new URL('https://example.com/ad/12'))).toBe(true);
    expect(isSafeCrawlPath(new URL('https://example.com/account/delete'))).toBe(false);
  });
});

describe('selected business place URL policy', () => {
  it('accepts official detail URLs and strips tracking', () => {
    expect(canonicalBusinessUrl('balad', 'https://www.balad.ir/p/shop-id/?utm_source=test#phone')).toBe('https://balad.ir/p/shop-id');
    expect(canonicalBusinessUrl('neshan', 'https://neshan.org/maps/places/place-id?utm_medium=test')).toBe('https://neshan.org/maps/places/place-id');
    expect(canonicalBusinessUrl('google-maps', 'https://www.google.com/maps/place/Shop?cid=123456789&utm_source=test')).toContain('cid=123456789');
    expect(canonicalBusinessUrl('google-maps', 'https://www.google.com/maps/search/?api=1&query=Shop&query_place_id=ChIJ1234567')).toContain('query_place_id=ChIJ1234567');
  });

  it('rejects the wrong host, generic searches, short links and credential URLs', () => {
    for (const [source, value] of [
      ['balad', 'https://balad.ir.evil.com/p/shop'], ['neshan', 'https://evil.com/maps/places/shop'],
      ['google-maps', 'https://maps.app.goo.gl/abc'], ['google-maps', 'https://www.google.com/maps/search/?api=1&query=Shop'],
      ['balad', 'https://balad.ir/city-tehran/cat-shop'], ['neshan', 'https://neshan.org/maps'],
      ['balad', 'http://balad.ir/p/shop'], ['balad', 'https://user:password@balad.ir/p/shop'],
    ] as const) expect(() => canonicalBusinessUrl(source, value)).toThrow();
    expect(isBrowserOnlySourceUrl(new URL('https://www.google.com/maps/search/'))).toBe(true);
    expect(isBrowserOnlySourceUrl(new URL('https://www.google.com/search?q=shop'))).toBe(false);
  });
});
