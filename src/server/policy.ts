import { isIP } from 'node:net';
import type { MapSourceId } from '../shared/types.js';

const blockedHostnames = new Set(['localhost', 'localhost.localdomain', '0.0.0.0']);

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const a = parts[0] ?? 0;
  const b = parts[1] ?? 0;
  const c = parts[2] ?? 0;
  return a === 0
    || a === 10
    || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 0 && c === 0)
    || (a === 192 && b === 168)
    || (a === 198 && (b === 18 || b === 19))
    || a >= 224;
}

function isPrivateIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice(7);
    if (isIP(mapped) === 4) return isPrivateIpv4(mapped);
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1]!, 16);
      const lo = parseInt(hexMatch[2]!, 16);
      return isPrivateIpv4(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
    }
    return true;
  }
  const firstGroup = normalized.split(':')[0] || '0';
  const first = parseInt(firstGroup, 16);
  if (!Number.isFinite(first)) return true;
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (normalized.startsWith('64:ff9b:')) return true; // NAT64
  if (normalized.startsWith('2001:db8:')) return true; // documentation
  return false;
}

export function isBlockedIpAddress(address: string): boolean {
  const cleaned = address.replace(/^\[|\]$/g, '').trim();
  const family = isIP(cleaned);
  if (family === 4) return isPrivateIpv4(cleaned);
  if (family === 6) return isPrivateIpv6(cleaned);
  return false;
}

export function validatePublicUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('لینک هدف معتبر نیست.');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('فقط لینک HTTP یا HTTPS مجاز است.');
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  const ipHostname = hostname.replace(/^\[|\]$/g, '');
  if (blockedHostnames.has(hostname) || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('نشانی‌های محلی یا داخلی قابل خزش نیستند.');
  }
  if (isIP(ipHostname) && isBlockedIpAddress(ipHostname)) {
    throw new Error('آدرس IP خصوصی قابل خزش نیست.');
  }
  if (url.username || url.password) throw new Error('لینک دارای نام کاربری یا رمز عبور مجاز نیست.');
  if (url.port && !['80', '443'].includes(url.port)) throw new Error('فقط پورت‌های استاندارد وب مجاز هستند.');
  url.hash = '';
  return url;
}

export function isSameSite(candidate: URL, root: URL): boolean {
  const normalize = (host: string) => host.toLowerCase().replace(/^www\./, '');
  return normalize(candidate.hostname) === normalize(root.hostname);
}

export function isSafeCrawlPath(url: URL): boolean {
  const value = `${url.pathname}${url.search}`.toLowerCase();
  const blocked = ['/login', '/signin', '/signup', '/register', '/account', '/profile', '/settings', '/logout', '/payment', '/checkout', '/delete', '/edit', '/create', '/new-ad', '/post-ad'];
  return !blocked.some((part) => value.includes(part));
}

/** Validates one selected official place page. It never follows a short URL. */
export function canonicalBusinessUrl(source: MapSourceId | 'avval', value: string): string {
  const url = validatePublicUrl(value);
  if (url.protocol !== 'https:') throw new Error('لینک مکان باید HTTPS و مربوط به سایت رسمی باشد.');
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (source === 'balad') {
    if (host !== 'balad.ir' || !/^\/p\/[^/]+\/?$/.test(url.pathname)) throw new Error('لینک باید صفحهٔ یک مکان در بلد باشد، نه صفحهٔ جستجو.');
    url.hostname = 'balad.ir'; url.search = '';
  } else if (source === 'neshan') {
    if (host !== 'neshan.org' || !/^\/maps\/places\/[^/]+(?:\/[^/]+)?\/?$/.test(url.pathname)) throw new Error('لینک باید صفحهٔ یک مکان در نشان باشد، نه صفحهٔ جستجو.');
    url.hostname = 'neshan.org'; url.search = '';
  } else if (source === 'avval') {
    if (host !== 'avval.ir' || !url.pathname || url.pathname === '/' || /^\/search(?:\/|$)/i.test(url.pathname)) {
      throw new Error('لینک باید صفحهٔ یک کسب‌وکار مشخص در کتاب اول باشد، نه صفحهٔ جستجو.');
    }
    url.hostname = 'avval.ir'; url.search = '';
  } else if (source === 'google-maps') {
    if (!['google.com', 'maps.google.com'].includes(host)) throw new Error('لینک باید صفحهٔ رسمی Google Maps باشد. لینک کوتاه را ابتدا در مرورگر باز کن.');
    const isPlace = /^\/maps\/place\/[^/]+/.test(url.pathname);
    const cid = url.searchParams.get('cid');
    const placeId = url.searchParams.get('query_place_id');
    const identifiedPlace = (cid && /^\d{5,30}$/.test(cid)) || (placeId && /^[A-Za-z0-9_-]{6,200}$/.test(placeId));
    if (!isPlace && !(url.pathname.startsWith('/maps') && identifiedPlace)) throw new Error('لینک باید مکان مشخص Google Maps باشد؛ جستجوی عمومی قابل ثبت نیست.');
    url.hostname = 'www.google.com';
    const retained = new URLSearchParams();
    for (const key of ['cid', 'query_place_id', 'query', 'api', 'data']) {
      const item = url.searchParams.get(key); if (item) retained.set(key, item);
    }
    retained.sort(); url.search = retained.toString();
  } else throw new Error('منبع نقشه پشتیبانی نمی‌شود.');
  url.pathname = url.pathname.replace(/\/$/, ''); url.hash = '';
  return url.toString();
}

export function isBrowserOnlySourceUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  return ['neshan.org', 'balad.ir', 'avval.ir', 'maps.google.com'].includes(host)
    || (host === 'google.com' && /^\/maps(?:\/|$)/.test(url.pathname));
}
