/**
 * Shared pure security & validation helpers (browser- and Node-safe).
 */

export function parseClampedInt(value: unknown, fallback: number, min: number, max: number): number {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(parsed)));
}

export function neutralizeFormula(value: unknown): string {
  const text = String(value ?? '').replace(/\u0000/g, '');
  if (/^[\s\uFEFF]*[=+\-@\t\r]/.test(text)) {
    return `'${text}`;
  }
  return text;
}

export function safeCsvCell(value: unknown): string {
  const text = neutralizeFormula(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export function safeHttpUrl(raw: unknown): string | null {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function toAsciiDigits(input: string): string {
  return input
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

export function normalizeIranMobile(raw: unknown): string | null {
  const digits = toAsciiDigits(String(raw ?? '')).replace(/[^\d+]/g, '');
  if (!digits) return null;
  let cleaned = digits;
  if (cleaned.startsWith('+98')) cleaned = `0${cleaned.slice(3)}`;
  else if (cleaned.startsWith('0098')) cleaned = `0${cleaned.slice(4)}`;
  else if (cleaned.startsWith('98') && cleaned.length === 12) cleaned = `0${cleaned.slice(2)}`;
  else if (cleaned.startsWith('9') && cleaned.length === 10) cleaned = `0${cleaned}`;
  if (/^09\d{9}$/.test(cleaned)) return cleaned;
  return null;
}

export function safeTelHref(raw: unknown): string | null {
  const digits = toAsciiDigits(String(raw ?? '')).replace(/[^\d+]/g, '');
  if (!digits || digits.replace(/\+/g, '').length < 7) return null;
  return `tel:${digits}`;
}

export function normalizeSearchText(value: unknown): string {
  return toAsciiDigits(String(value ?? ''))
    .replace(/[\u200c\u200d\u200e\u200f\uFEFF]/g, ' ')
    .replace(/[ي]/g, 'ی')
    .replace(/[ك]/g, 'ک')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
