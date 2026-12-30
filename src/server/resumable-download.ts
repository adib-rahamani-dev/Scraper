import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const PROTECTED_USER_DATA_ENTRIES = [
  'data',
  'data/lead-radar.db',
  'data/companion.db',
  'data/license.lic',
  'data/.lr-clock-anchor',
  'data/.lr-license-meta.json',
  'data/revoked-licenses.json',
  'data/hwid-reset-requests.json',
  'profiles',
] as const;

export function isProtectedUserPath(relativePath: string): boolean {
  const norm = relativePath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '').toLowerCase();
  if (!norm) return false;
  return PROTECTED_USER_DATA_ENTRIES.some((entry) => norm === entry || norm.startsWith(`${entry}/`));
}

export interface ResumableDownloadOptions {
  maxBytes: number;
  expectedSha256?: string;
  maxAttempts?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  onProgress?: (downloadedBytes: number, totalBytes: number | null) => void;
}

export interface ResumableDownloadResult {
  targetPath: string;
  bytes: number;
  sha256: string;
  resumedFromBytes: number;
  attempts: number;
}

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/**
 * Downloads a file into `<targetPath>.part` using HTTP Range requests so interrupted
 * downloads resume safely without restarting from byte 0. Verifies SHA-256 before
 * atomically moving into `<targetPath>`.
 */
export async function downloadResumable(
  url: string,
  targetPath: string,
  options: ResumableDownloadOptions,
): Promise<ResumableDownloadResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const maxAttempts = Math.max(1, Math.min(8, options.maxAttempts ?? 4));
  const timeoutMs = Math.max(1000, options.timeoutMs ?? 60_000);
  const partPath = `${targetPath}.part`;
  mkdirSync(dirname(targetPath), { recursive: true });

  const initialOffset = existsSync(partPath) ? statSync(partPath).size : 0;
  let resumedFromBytes = initialOffset;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const currentOffset = existsSync(partPath) ? statSync(partPath).size : 0;
      if (currentOffset > options.maxBytes) {
        unlinkSync(partPath);
        throw new Error('حجم فایل نیمه‌تمام از سقف مجاز بیشتر است.');
      }

      const headers: Record<string, string> = {};
      if (currentOffset > 0) headers.Range = `bytes=${currentOffset}-`;

      const res = await fetchFn(url, {
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.status === 416) {
        // Already completely downloaded according to server range.
        break;
      }
      if (!res.ok) {
        throw new Error(`خطای دریافت فایل آپدیت (HTTP ${res.status})`);
      }

      const isPartial = res.status === 206;
      if (!isPartial && currentOffset > 0) {
        // Server ignored Range header; restart cleanly from 0.
        writeFileSync(partPath, Buffer.alloc(0));
        resumedFromBytes = 0;
      }

      const contentLenHeader = res.headers.get('content-length');
      const contentLen = contentLenHeader ? Number(contentLenHeader) : null;
      const startSize = isPartial ? currentOffset : 0;
      const totalBytes = contentLen !== null && Number.isFinite(contentLen) ? startSize + contentLen : null;

      if (totalBytes !== null && totalBytes > options.maxBytes) {
        throw new Error('حجم فایل آپدیت از سقف مجاز بیشتر است.');
      }

      const body = res.body;
      let downloaded = startSize;
      if (body) {
        const reader = body.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
            downloaded += chunk.length;
            if (downloaded > options.maxBytes) {
              await reader.cancel().catch(() => {});
              throw new Error('حجم دانلود از سقف مجاز فراتر رفت.');
            }
            appendFileSync(partPath, chunk);
            options.onProgress?.(downloaded, totalBytes);
          }
        } finally {
          reader.releaseLock();
        }
      } else {
        const buf = Buffer.from(await res.arrayBuffer());
        downloaded += buf.length;
        if (downloaded > options.maxBytes) throw new Error('حجم دانلود از سقف مجاز فراتر رفت.');
        appendFileSync(partPath, buf);
        options.onProgress?.(downloaded, totalBytes);
      }

      const finalSha = sha256File(partPath);
      if (options.expectedSha256 && finalSha.toLowerCase() !== options.expectedSha256.trim().toLowerCase()) {
        unlinkSync(partPath);
        throw new Error('امضای SHA-256 فایل دانلودشده با نسخهٔ رسمی تطابق ندارد.');
      }

      renameSync(partPath, targetPath);
      return {
        targetPath,
        bytes: statSync(targetPath).size,
        sha256: finalSha,
        resumedFromBytes,
        attempts: attempt,
      };
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(2000, attempt * 150)));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('دانلود قابل‌ادامه ناموفق بود.');
}
