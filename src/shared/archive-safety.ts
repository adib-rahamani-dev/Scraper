export interface ArchiveValidationResult {
  ok: boolean;
  reason?: string;
}

const RESERVED_WINDOWS_NAMES = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;

/**
 * Mirrors ExtractUpdate.cs path-safety checks so archive validation is
 * covered cross-platform on Linux, macOS, and Windows CI runners.
 */
export function validateArchiveEntryPaths(entryNames: string[]): ArchiveValidationResult {
  if (entryNames.length > 50_000) {
    return { ok: false, reason: 'Too many archive entries.' };
  }
  const seen = new Set<string>();
  for (const raw of entryNames) {
    const name = raw.replace(/\\/g, '/').replace(/\/+$/, '');
    if (!name) continue;
    if (name.startsWith('/') || name.includes(':') || name.includes('\0')) {
      return { ok: false, reason: `Invalid entry name: ${raw}` };
    }
    for (const part of name.split('/')) {
      if (
        !part ||
        part === '.' ||
        part === '..' ||
        part.endsWith('.') ||
        part.endsWith(' ') ||
        RESERVED_WINDOWS_NAMES.test(part)
      ) {
        return { ok: false, reason: `Unsafe path segment in entry: ${raw}` };
      }
    }
    const folded = name.toLowerCase();
    if (seen.has(folded)) {
      return { ok: false, reason: `Duplicate case-insensitive entry: ${raw}` };
    }
    seen.add(folded);
  }
  return { ok: true };
}
