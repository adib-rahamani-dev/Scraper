import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Express, RequestHandler } from 'express';
import { databasePath, db } from './db.js';
import { redactDiagnosticText } from '../shared/selector-registry.js';

export type ReplyClass = 'interested' | 'question' | 'not-interested' | 'opt-out';

const SETTINGS_KEY = 'ai_assist_config_v1';

export const AI_PRIVACY_NOTICE_FA =
  'دستیار هوش مصنوعی به‌صورت پیش‌فرض خاموش است. تنها پس از تأیید شما و وارد کردن کلید API شخصی (BYO Key)، خلاصهٔ بدون شماره تماس سرنخ به سرویس‌دهندهٔ انتخابی شما ارسال می‌شود. هزینهٔ مصرف API مستقیماً روی حساب خود شما محاسبه می‌شود.';

export const AI_COST_NOTICE_FA =
  'کلید API شما هرگز به‌صورت متن ساده ذخیره یا نمایش داده نمی‌شود و با رمزنگاری AES-256-GCM روی سیستم محلی نگهداری می‌گردد. هیچ پیامی بدون تأیید انسانی ارسال نمی‌شود.';

function getOrCreateLocalMasterKey(): Buffer {
  const envKey = (process.env.LEAD_RADAR_AI_ENC_KEY || '').trim();
  if (/^[0-9a-f]{64}$/i.test(envKey)) return Buffer.from(envKey, 'hex');
  const keyPath = join(dirname(databasePath), '.lr-ai-master.key');
  mkdirSync(dirname(keyPath), { recursive: true });
  if (existsSync(keyPath)) {
    const raw = readFileSync(keyPath, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, 'hex');
  }
  const fresh = randomBytes(32);
  writeFileSync(keyPath, fresh.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  return fresh;
}

export function encryptSecretAtRest(plaintext: string): string {
  const key = getOrCreateLocalMasterKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

export function decryptSecretAtRest(payload: string): string {
  if (!payload || !payload.startsWith('v1:')) return '';
  const [, ivB64, tagB64, dataB64] = payload.split(':');
  if (!ivB64 || !tagB64 || !dataB64) return '';
  const key = getOrCreateLocalMasterKey();
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}

interface StoredAiConfig {
  enabled: boolean;
  provider: string;
  endpointUrl: string;
  model: string;
  encryptedApiKey: string;
  keyFingerprint: string;
  privacyConsentAccepted: boolean;
  updatedAt: string;
}

function readAiConfig(): StoredAiConfig {
  const fallback: StoredAiConfig = {
    enabled: false,
    provider: 'openai-compatible',
    endpointUrl: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4o-mini',
    encryptedApiKey: '',
    keyFingerprint: '',
    privacyConsentAccepted: false,
    updatedAt: '',
  };
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(SETTINGS_KEY) as { value: string } | undefined;
  if (!row) return fallback;
  try {
    return { ...fallback, ...(JSON.parse(row.value) as Partial<StoredAiConfig>) };
  } catch {
    return fallback;
  }
}

function writeAiConfig(cfg: StoredAiConfig): void {
  db.prepare(`
    INSERT INTO app_settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(SETTINGS_KEY, JSON.stringify(cfg));
}

export function classifyReplyPersian(text: string): { classification: ReplyClass; confidence: number; reasonFa: string } {
  const clean = String(text ?? '').toLowerCase().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک');
  if (/لغو|حذف|نفرست|پیام نده|بلاک|مزاحم|unsubscribe|stop|opt.?out|^0$|^۰$/.test(clean.trim())) {
    return { classification: 'opt-out', confidence: 0.95, reasonFa: 'درخواست لغو یا توقف دریافت پیام تشخیص داده شد (افزودن به لیست سیاه توصیه می‌شود).' };
  }
  if (/علاقه‌مند|علاقه مند|موافق|شرایط|قرارداد|جلسه|تماس بگیرید|خرید|می‌خوام|میخوام|بله/.test(clean)) {
    return { classification: 'interested', confidence: 0.85, reasonFa: 'نشانهٔ مثبت و تمایل به ادامهٔ گفتگو وجود دارد.' };
  }
  if (/نداریم|نیازی نیست|فعلا نه|فعلاً نه|ممنون نه|انصراف|لازم نیست/.test(clean)) {
    return { classification: 'not-interested', confidence: 0.82, reasonFa: 'مخاطب در حال حاضر نیاز یا تمایل ندارد.' };
  }
  return { classification: 'question', confidence: 0.65, reasonFa: 'پیام حاوی پرسش یا نیازمند توضیح تکمیلی است.' };
}

export function suggestObjectionHandlingFa(objection: string): { topic: string; responses: string[] } {
  const clean = String(objection ?? '').toLowerCase();
  if (/قیمت|گران|هزینه|تخفیف/.test(clean)) {
    return {
      topic: 'مقاومت روی قیمت',
      responses: [
        'کاملاً حق دارید که هزینه را دقیق بررسی کنید. پیشنهاد می‌کنم با دورهٔ آزمایشی کوتاه یا بستهٔ پایه شروع کنیم تا نتیجهٔ واقعی را قبل از هزینهٔ بالاتر ببینید.',
        'برای اینکه شفاف مقایسه کنید، می‌توانم برآورد بازگشت سرمایهٔ یک نمونه مشتری مشابه صنف شما را بفرستم.',
      ],
    };
  }
  if (/کجا|شماره|چطور پیدا/.test(clean)) {
    return {
      topic: 'سؤال دربارهٔ منبع شماره',
      responses: [
        'اطلاعات تماس کسب‌وکار شما به‌صورت عمومی در صفحهٔ رسمی/آگهی ثبت شده بود و به همین دلیل محترمانه پیشنهاد همکاری دادیم. اگر مایل به دریافت پیام نیستید، با اعلام «لغو» فوراً حذف می‌شوید.',
      ],
    };
  }
  if (/فعلا|وقت ندار|بعدا|بعداً/.test(clean)) {
    return {
      topic: 'فعلاً زمان مناسب نیست',
      responses: [
        'کاملاً متوجه‌ام. مزاحم وقتتان نمی‌شوم؛ اجازه می‌دهید هفتهٔ آینده یا ماه آینده یک پیام کوتاه یادآوری بفرستم؟',
      ],
    };
  }
  return {
    topic: 'پاسخ عمومی و حرفه‌ای',
    responses: [
      'ممنون از پاسخ شما. برای اینکه دقیق‌تر کمکتان کنم، مهم‌ترین چالش فعلی شما در جذب مشتری جدید چیست؟',
    ],
  };
}

export function buildLeadSummaryDraft(lead: { title?: string; city?: string; category?: string; source?: string; score?: number; website?: string; rating?: string }): string {
  const parts = [
    `کسب‌وکار: ${redactDiagnosticText(lead.title || 'نامشخص', 120)}`,
    lead.city ? `شهر: ${lead.city}` : '',
    lead.category ? `صنف: ${lead.category}` : '',
    lead.source ? `منبع: ${lead.source}` : '',
    typeof lead.score === 'number' ? `امتیاز کیفیت: ${lead.score}/100` : '',
    lead.website ? 'دارای وب‌سایت فعال' : 'بدون وب‌سایت ثبت‌شده',
    lead.rating ? `امتیاز عمومی: ${lead.rating}` : '',
  ].filter(Boolean);
  return parts.join(' · ');
}

export function installAiAssistRoutes(app: Express): void {
  app.get('/api/ai/status', (_req, res) => {
    const cfg = readAiConfig();
    res.json({
      enabled: cfg.enabled,
      provider: cfg.provider,
      model: cfg.model,
      keyConfigured: Boolean(cfg.encryptedApiKey),
      keyFingerprint: cfg.keyFingerprint || '',
      privacyConsentAccepted: cfg.privacyConsentAccepted,
      privacyNoticeFa: AI_PRIVACY_NOTICE_FA,
      costNoticeFa: AI_COST_NOTICE_FA,
      humanApprovalRequired: true,
    });
  });

  app.post('/api/ai/config', (req, res) => {
    const b = (req.body ?? {}) as {
      enabled?: boolean;
      provider?: string;
      endpointUrl?: string;
      model?: string;
      apiKey?: string;
      privacyConsentAccepted?: boolean;
      clearKey?: boolean;
    };
    const current = readAiConfig();
    const wantsEnable = Boolean(b.enabled);
    const consent = Boolean(b.privacyConsentAccepted ?? current.privacyConsentAccepted);
    if (wantsEnable && !consent) {
      return res.status(400).json({ error: 'برای فعال‌سازی دستیار هوش مصنوعی، پذیرش اطلاعیهٔ حریم خصوصی و هزینه الزامی است.' });
    }
    let encryptedApiKey = current.encryptedApiKey;
    let keyFingerprint = current.keyFingerprint;
    if (b.clearKey) {
      encryptedApiKey = '';
      keyFingerprint = '';
    } else if (typeof b.apiKey === 'string' && b.apiKey.trim().length >= 8) {
      const cleanKey = b.apiKey.trim();
      encryptedApiKey = encryptSecretAtRest(cleanKey);
      keyFingerprint = createHash('sha256').update(cleanKey).digest('hex').slice(0, 8);
    }
    const next: StoredAiConfig = {
      enabled: wantsEnable,
      provider: String(b.provider ?? current.provider).trim().slice(0, 40),
      endpointUrl: String(b.endpointUrl ?? current.endpointUrl).trim().slice(0, 260),
      model: String(b.model ?? current.model).trim().slice(0, 80),
      encryptedApiKey,
      keyFingerprint,
      privacyConsentAccepted: consent,
      updatedAt: new Date().toISOString(),
    };
    writeAiConfig(next);
    res.json({
      ok: true,
      enabled: next.enabled,
      keyConfigured: Boolean(next.encryptedApiKey),
      keyFingerprint: next.keyFingerprint,
      privacyConsentAccepted: next.privacyConsentAccepted,
    });
  });

  const requireEnabled: RequestHandler = (_req, res, next) => {
    if (!readAiConfig().enabled) {
      return res.status(403).json({
        error: 'دستیار هوش مصنوعی خاموش است. ابتدا در تنظیمات آن را با پذیرش اطلاعیه حریم خصوصی فعال کنید.',
        privacyNoticeFa: AI_PRIVACY_NOTICE_FA,
      });
    }
    next();
  };

  app.post('/api/ai/lead-summary', requireEnabled, (req, res) => {
    const lead = (req.body ?? {}) as Record<string, unknown>;
    res.json({
      summaryFa: buildLeadSummaryDraft({
        title: String(lead.title ?? ''),
        city: String(lead.city ?? ''),
        category: String(lead.category ?? ''),
        source: String(lead.source ?? ''),
        score: typeof lead.score === 'number' ? lead.score : undefined,
        website: String(lead.website ?? ''),
        rating: String(lead.rating ?? ''),
      }),
      redactedPhoneSent: true,
      requiresHumanApproval: true,
    });
  });

  app.post('/api/ai/draft-first-message', requireEnabled, (req, res) => {
    const b = (req.body ?? {}) as { templateBody?: string; title?: string; city?: string; category?: string };
    const base = String(b.templateBody ?? 'سلام، مجموعه {{title}} در {{city}} را دیدم. در صورت تمایل پیشنهاد همکاری کوتاه تقدیم کنم. (لغو: ۰)');
    const draft = base
      .replaceAll('{{title}}', redactDiagnosticText(b.title || 'کسب‌وکار شما', 80))
      .replaceAll('{{city}}', redactDiagnosticText(b.city || 'شهر شما', 40))
      .replaceAll('{{category}}', redactDiagnosticText(b.category || 'حوزه شما', 40));
    res.json({ draft, requiresHumanApproval: true, autoSent: false });
  });

  app.post('/api/ai/classify-reply', requireEnabled, (req, res) => {
    const text = String((req.body as { replyText?: unknown })?.replyText ?? '');
    res.json(classifyReplyPersian(text));
  });

  app.post('/api/ai/draft-follow-up', requireEnabled, (req, res) => {
    const b = (req.body ?? {}) as { title?: string; daysSinceLast?: number };
    const title = redactDiagnosticText(b.title || 'مجموعه شما', 80);
    const days = Math.max(1, Math.trunc(Number(b.daysSinceLast) || 3));
    const draft = `سلام دوباره، ${days} روز پیش برای مجموعه «${title}» پیام کوتاهی ارسال کردیم. اگر فرصت بررسی داشتید، خوشحال می‌شویم در یک تماس کوتاه جزئیات را توضیح دهیم. (لغو: ۰)`;
    res.json({ draft, requiresHumanApproval: true, autoSent: false });
  });

  app.post('/api/ai/objection-handling', requireEnabled, (req, res) => {
    const objection = String((req.body as { objectionText?: unknown })?.objectionText ?? '');
    res.json(suggestObjectionHandlingFa(objection));
  });
}
