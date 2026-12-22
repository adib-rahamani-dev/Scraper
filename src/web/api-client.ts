export class ApiAuthError extends Error {
  constructor(message = 'برای ادامه وارد پنل شوید.') {
    super(message);
    this.name = 'ApiAuthError';
  }
}

export class ApiLicenseError extends Error {
  license: unknown;
  constructor(message = 'لایسنس معتبر نیاز است.', license?: unknown) {
    super(message);
    this.name = 'ApiLicenseError';
    this.license = license;
  }
}

let onAuthRequired: (() => void) | null = null;
let onLicenseRequired: ((license: unknown) => void) | null = null;

export function registerApiHandlers(handlers: {
  onAuth?: () => void;
  onLicense?: (license: unknown) => void;
}) {
  onAuthRequired = handlers.onAuth ?? null;
  onLicenseRequired = handlers.onLicense ?? null;
}

export async function apiFetch<T = unknown>(
  url: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init.body && typeof init.body === 'string' ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (response.status === 401) {
    onAuthRequired?.();
    throw new ApiAuthError(String(payload.error || 'برای دیدن بانک شماره‌ها وارد پنل شوید.'));
  }
  if (response.status === 402) {
    onLicenseRequired?.(payload.license);
    throw new ApiLicenseError(String(payload.error || 'فعال‌سازی لایسنس معتبر الزامی است.'), payload.license);
  }
  if (!response.ok) {
    throw new Error(String(payload.error || `خطای سرور (${response.status})`));
  }
  return payload as T;
}
