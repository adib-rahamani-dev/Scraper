import { createCipheriv, createDecipheriv, createHash, createHmac, generateKeyPairSync, randomBytes, sign, timingSafeEqual, verify } from 'node:crypto';

export type LicensePlan = 'trial' | 'basic' | 'pro' | 'team' | 'standard' | 'enterprise';

export type LicensePayload = {
  v: 1;
  lid: string;
  customer: string;
  plan: LicensePlan;
  hwidHash: string;
  issuedAt: string;
  expiresAt: string | null;
  maxOfflineDays: number;
  features: string[];
  wrappedCmk: string; // base64(iv[12] + tag[16] + ciphertext) encrypted with SHA-256(salt, hwidHash, lid)
};

export type LicenseTrustConfig = {
  format: 'lead-radar-license-trust-v1';
  licensePublicKey: string; // RSA-2048 SPKI PEM
  licenseServerUrl?: string;
};

export type LicenseVerificationResult = {
  valid: boolean;
  reason?: string;
  code?: 'missing' | 'malformed' | 'invalid-signature' | 'hwid-mismatch' | 'expired' | 'clock-rollback' | 'revoked';
  payload?: LicensePayload;
  daysRemaining?: number | null;
  cmk?: Buffer;
};

const APP_LICENSE_SALT = 'LeadRadar::Commercial::HWID::KeyWrap::v1';
const CLOCK_HMAC_SALT = 'LeadRadar::ClockAnchor::v1';

export function formatHwidCode(hwidHash: string): string {
  const clean = hwidHash.replace(/[^a-f0-9]/gi, '').toUpperCase().slice(0, 20);
  const groups = clean.match(/.{1,4}/g) ?? [];
  return `LR-${groups.join('-')}`;
}

export function hashHwidFactors(factors: {
  machineGuid?: string;
  cpuId?: string;
  boardSerial?: string;
  diskSerial?: string;
  osHostname?: string;
}): { hwidHash: string; hwidCode: string } {
  const normalized = [
    (factors.machineGuid ?? '').trim().toLowerCase(),
    (factors.cpuId ?? '').trim().toLowerCase(),
    (factors.boardSerial ?? '').trim().toLowerCase(),
    (factors.diskSerial ?? '').trim().toLowerCase(),
  ].join('|');
  const seed = normalized.replace(/\|/g, '') ? normalized : `fallback|${(factors.osHostname ?? 'unknown').trim().toLowerCase()}`;
  const hwidHash = createHash('sha256').update(`${APP_LICENSE_SALT}::${seed}`).digest('hex');
  return { hwidHash, hwidCode: formatHwidCode(hwidHash) };
}

export function deriveLicenseWrapKey(hwidHash: string, licenseId: string): Buffer {
  return createHash('sha256').update(`${APP_LICENSE_SALT}::${hwidHash.toLowerCase()}::${licenseId}`).digest();
}

export function wrapContentMasterKey(cmk: Buffer, hwidHash: string, licenseId: string): string {
  const key = deriveLicenseWrapKey(hwidHash, licenseId);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(cmk), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64url');
}

export function unwrapContentMasterKey(wrappedCmk: string, hwidHash: string, licenseId: string): Buffer {
  const raw = Buffer.from(wrappedCmk, 'base64url');
  if (raw.length < 29) throw new Error('کلید رمزگشایی بسته نامعتبر است.');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ciphertext = raw.subarray(28);
  const key = deriveLicenseWrapKey(hwidHash, licenseId);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function generateLicenseKeyPair(): { publicKey: string; privateKey: string; cmk: Buffer } {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKey, privateKey, cmk: randomBytes(32) };
}

export function signLicenseToken(payload: LicensePayload, privateKeyPem: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = sign('RSA-SHA256', Buffer.from(`LR1.${encoded}`, 'utf8'), privateKeyPem).toString('base64url');
  return `LR1.${encoded}.${signature}`;
}

export function issueLicenseToken(params: {
  lid: string;
  customer: string;
  plan: LicensePlan;
  hwidHash: string;
  days: number | null;
  maxOfflineDays?: number;
  features?: string[];
  cmk: Buffer;
  privateKeyPem: string;
  now?: Date;
}): string {
  const now = params.now ?? new Date();
  const expiresAt = params.days === null ? null : new Date(now.getTime() + params.days * 86_400_000).toISOString();
  const hwidHash = params.hwidHash.trim().toLowerCase();
  const payload: LicensePayload = {
    v: 1,
    lid: params.lid,
    customer: params.customer.trim() || 'مشتری رادار لید',
    plan: params.plan,
    hwidHash,
    issuedAt: now.toISOString(),
    expiresAt,
    maxOfflineDays: params.maxOfflineDays ?? 30,
    features: params.features ?? ['scraper', 'extension', 'outreach', 'maps', 'export'],
    wrappedCmk: wrapContentMasterKey(params.cmk, hwidHash, params.lid),
  };
  return signLicenseToken(payload, params.privateKeyPem);
}

export const LICENSE_ERROR_MESSAGES_FA: Record<string, string> = {
  missing: 'برنامه فعال نشده است. کد لایسنس معتبر وارد کنید یا درخواست لایسنس آزمایشی ۷ روزه بدهید.',
  malformed: 'فرمت یا ساختار کد لایسنس معتبر نیست. کلید را کامل و بدون فاصلهٔ اضافه کپی کنید.',
  'invalid-signature': 'امضای دیجیتال لایسنس نامعتبر است یا دست‌کاری شده است.',
  'hwid-mismatch': 'این لایسنس متعلق به سیستم دیگری است. اگر سخت‌افزارتان عوض شده، درخواست انتقال HWID ثبت کنید.',
  revoked: 'این لایسنس ابطال شده است. برای بررسی یا بازیابی با پشتیبانی تماس بگیرید.',
  'clock-rollback': 'اختلاف غیرعادی در تاریخ و ساعت سیستم شناسایی شد. ساعت ویندوز را روی حالت خودکار قرار دهید.',
  expired: 'مدت اعتبار لایسنس به پایان رسیده است. برای تمدید بدون از دست رفتن اطلاعات اقدام کنید.',
};

export const DEFAULT_OFFLINE_GRACE_DAYS = 7;
export const DEFAULT_EXPIRING_ALERT_DAYS = 7;

export function isLicenseExpiringSoon(daysRemaining: number | null | undefined, thresholdDays = DEFAULT_EXPIRING_ALERT_DAYS): boolean {
  return typeof daysRemaining === 'number' && Number.isFinite(daysRemaining) && daysRemaining > 0 && daysRemaining <= thresholdDays;
}

export function verifyLicenseToken(
  token: string,
  options: {
    publicKeyPem: string;
    expectedHwidHash: string;
    revokedIds?: string[];
    highWaterTimestampMs?: number;
    nowMs?: number;
  },
): LicenseVerificationResult {
  const clean = token.trim();
  if (!clean) return { valid: false, code: 'missing', reason: 'کد لایسنس وارد نشده است.' };

  const parts = clean.split('.');
  if (parts.length !== 3 || parts[0] !== 'LR1' || !parts[1] || !parts[2]) {
    return { valid: false, code: 'malformed', reason: 'فرمت کد لایسنس معتبر نیست.' };
  }

  let verified = false;
  try {
    verified = verify(
      'RSA-SHA256',
      Buffer.from(`LR1.${parts[1]}`, 'utf8'),
      options.publicKeyPem,
      Buffer.from(parts[2], 'base64url'),
    );
  } catch {
    return { valid: false, code: 'invalid-signature', reason: 'امضای دیجیتال لایسنس نامعتبر است.' };
  }
  if (!verified) {
    return { valid: false, code: 'invalid-signature', reason: 'امضای لایسنس دست‌کاری شده یا جعلی است.' };
  }

  let payload: LicensePayload;
  try {
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as LicensePayload;
  } catch {
    return { valid: false, code: 'malformed', reason: 'ساختار دادهٔ لایسنس خراب است.' };
  }

  if (
    payload.v !== 1 ||
    typeof payload.lid !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(payload.hwidHash) ||
    typeof payload.issuedAt !== 'string' ||
    typeof payload.wrappedCmk !== 'string'
  ) {
    return { valid: false, code: 'malformed', reason: 'اطلاعات لایسنس ناقص است.' };
  }

  if (payload.hwidHash.toLowerCase() !== options.expectedHwidHash.toLowerCase()) {
    return {
      valid: false,
      code: 'hwid-mismatch',
      reason: 'این لایسنس متعلق به سیستم دیگری است و روی این سخت‌افزار کار نمی‌کند.',
      payload,
    };
  }

  const lidHash = createHash('sha256').update(payload.lid).digest('hex');
  if (options.revokedIds?.some((id) => id === payload.lid || id === lidHash)) {
    return {
      valid: false,
      code: 'revoked',
      reason: 'این لایسنس ابطال (Revoke) شده است. با پشتیبانی تماس بگیرید.',
      payload,
    };
  }

  const nowMs = options.nowMs ?? Date.now();
  const issuedMs = Date.parse(payload.issuedAt);
  if (!Number.isFinite(issuedMs)) {
    return { valid: false, code: 'malformed', reason: 'تاریخ صدور لایسنس نامعتبر است.' };
  }

  // Anti-clock-rollback guard (allow 30-minute clock skew, reject large backward jumps)
  if (nowMs + 30 * 60_000 < issuedMs) {
    return {
      valid: false,
      code: 'clock-rollback',
      reason: LICENSE_ERROR_MESSAGES_FA['clock-rollback'],
      payload,
    };
  }
  if (options.highWaterTimestampMs && nowMs + 6 * 3_600_000 < options.highWaterTimestampMs) {
    return {
      valid: false,
      code: 'clock-rollback',
      reason: LICENSE_ERROR_MESSAGES_FA['clock-rollback'],
      payload,
    };
  }

  let daysRemaining: number | null = null;
  if (payload.expiresAt !== null) {
    const expMs = Date.parse(payload.expiresAt);
    if (!Number.isFinite(expMs)) {
      return { valid: false, code: 'malformed', reason: LICENSE_ERROR_MESSAGES_FA.malformed };
    }
    if (nowMs > expMs) {
      return {
        valid: false,
        code: 'expired',
        reason: LICENSE_ERROR_MESSAGES_FA.expired,
        payload,
        daysRemaining: 0,
      };
    }
    daysRemaining = Math.max(1, Math.ceil((expMs - nowMs) / 86_400_000));
  }

  let cmk: Buffer;
  try {
    cmk = unwrapContentMasterKey(payload.wrappedCmk, options.expectedHwidHash, payload.lid);
  } catch {
    return {
      valid: false,
      code: 'hwid-mismatch',
      reason: LICENSE_ERROR_MESSAGES_FA['hwid-mismatch'],
      payload,
    };
  }

  return {
    valid: true,
    payload,
    daysRemaining,
    cmk,
  };
}

export function encryptReleasePayload(zipBuffer: Buffer, cmk: Buffer): {
  encryptedBuffer: Buffer;
  releaseKeyWrapped: string;
  encryptedSha256: string;
} {
  const releaseKey = randomBytes(32);
  const payloadIv = randomBytes(12);
  const payloadCipher = createCipheriv('aes-256-gcm', releaseKey, payloadIv);
  const encBody = Buffer.concat([payloadCipher.update(zipBuffer), payloadCipher.final()]);
  const payloadTag = payloadCipher.getAuthTag();
  const magic = Buffer.from('LRENC1\0\0', 'ascii');
  const encryptedBuffer = Buffer.concat([magic, payloadIv, payloadTag, encBody]);

  const wrapIv = randomBytes(12);
  const wrapCipher = createCipheriv('aes-256-gcm', cmk, wrapIv);
  const wrappedBody = Buffer.concat([wrapCipher.update(releaseKey), wrapCipher.final()]);
  const wrapTag = wrapCipher.getAuthTag();
  const releaseKeyWrapped = Buffer.concat([wrapIv, wrapTag, wrappedBody]).toString('base64');

  const encryptedSha256 = createHash('sha256').update(encryptedBuffer).digest('hex');
  return { encryptedBuffer, releaseKeyWrapped, encryptedSha256 };
}

export function decryptReleasePayload(encryptedBuffer: Buffer, releaseKeyWrapped: string, cmk: Buffer): Buffer {
  const wrapped = Buffer.from(releaseKeyWrapped, 'base64');
  if (wrapped.length < 29) throw new Error('کلید بسته رمزنگاری‌شده نامعتبر است.');
  const wrapDecipher = createDecipheriv('aes-256-gcm', cmk, wrapped.subarray(0, 12));
  wrapDecipher.setAuthTag(wrapped.subarray(12, 28));
  const releaseKey = Buffer.concat([wrapDecipher.update(wrapped.subarray(28)), wrapDecipher.final()]);

  if (encryptedBuffer.length < 36 || encryptedBuffer.subarray(0, 8).toString('ascii') !== 'LRENC1\0\0') {
    throw new Error('فرمت فایل رمزنگاری‌شدهٔ برنامه معتبر نیست.');
  }
  const iv = encryptedBuffer.subarray(8, 20);
  const tag = encryptedBuffer.subarray(20, 36);
  const ciphertext = encryptedBuffer.subarray(36);
  const decipher = createDecipheriv('aes-256-gcm', releaseKey, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function signClockAnchor(timestampMs: number, hwidHash: string): string {
  const ts = String(Math.floor(timestampMs));
  const mac = createHmac('sha256', `${CLOCK_HMAC_SALT}::${hwidHash}`).update(ts).digest('hex');
  return `${ts}.${mac}`;
}

export function verifyClockAnchor(raw: string, hwidHash: string): number | null {
  const [ts, mac] = raw.trim().split('.');
  if (!ts || !mac || !/^\d+$/.test(ts) || !/^[0-9a-f]{64}$/i.test(mac)) return null;
  const expected = createHmac('sha256', `${CLOCK_HMAC_SALT}::${hwidHash}`).update(ts).digest('hex');
  if (!timingSafeEqual(Buffer.from(mac, 'hex'), Buffer.from(expected, 'hex'))) return null;
  const parsed = Number(ts);
  return Number.isSafeInteger(parsed) ? parsed : null;
}
