# Lead Radar Pro — Full Agent & Cloud AI REST API (`v1`)

این مستندات برای اتصال مستقیم هوش مصنوعی ابری (**میوز / متا / GPT Actions / n8n**) و اسکریپت‌های اتوماسیون به پنل رادار لید طراحی شده است.

### دو روش اتصال از اینترنت (برای هوش مصنوعی ابری مثل میوز / متا):
1. **روش ۱ (آدرس ثابت ابری Vercel — پیشنهادی)**:
   - **Base URL**: `https://lead-radar-jade.vercel.app/api/v1`
   - **OpenAPI 3.1 Spec**: `https://lead-radar-jade.vercel.app/api/openapi.json`
   - کلید `lr_cloud_...` را از پنل ادمین `Vercel` بسازید و هم در برنامه ویندوز (تنظیمات ← اتصال ایجنت) و هم در هدر `Authorization: Bearer lr_cloud_...` به میوز/متا بدهید.
   - برای دریافت پاسخ همزمان دستورات ارسال پیام یا اسکرپ، پارامتر `?wait=true` اضافه کنید.

2. **روش ۲ (تونل مستقیم HTTPS لحظه‌ای با Cloudflare Tunnel)**:
   - در برنامه ویندوز (تنظیمات ← API و اتصال ایجنت) دکمه **«روشن کردن تونل HTTPS»** را بزنید تا یک آدرس زنده `https://xxxx.trycloudflare.com/api/v1` و `OpenAPI` همراه با کلید `Bearer` ساخته شود.

3. **دسترسی محلی (`localhost`)**:
   - **Base URL**: `http://127.0.0.1:4300/api/v1`
   - **OpenAPI 3.1 Spec**: `http://127.0.0.1:4300/api/openapi.json`

---

## ۱. وضعیت سیستم و قابلیت‌ها

| متد | مسیر | توضیح |
| --- | --- | --- |
| `GET` | `/api/v1/capabilities` | وضعیت لایسنس، نسخه، آپدیت، پل افزونه کروم، ریت‌لیمیت و وضعیت لاگین پیام‌رسان‌ها |
| `GET` | `/api/v1/analytics/summary` | آمار داشبورد (`totalLeads`, `uniquePhones`, `todayLeads`) و آمار ارسال پیام‌رسان‌ها |

---

## ۲. مدیریت کامل بانک سرنخ‌ها و CRM

| متد | مسیر | پارامترها / بدنه |
| --- | --- | --- |
| `GET` | `/api/v1/leads` | کوئری: `search`, `city`, `source`, `category`, `status` (`new\|qualified\|contacted\|excluded`), `phoneOnly=1`, `minScore`, `limit`, `offset` |
| `POST` | `/api/v1/leads` | `{ "title": "...", "phone": "0912...", "city": "تهران", "category": "...", "url": "...", "address": "..." }` |
| `POST` | `/api/v1/leads/bulk` | `{ "items": [ { "title": "...", "phone": "0912...", "city": "..." } ] }` (تا ۱۰۰۰ رکورد در هر درخواست) |
| `PATCH` | `/api/v1/leads/:id` | `{ "status": "qualified", "note": "یادداشت پیگیری" }` |
| `POST` | `/api/v1/leads/bulk-status` | `{ "ids": [1, 2, 3], "status": "contacted" }` |
| `DELETE` | `/api/v1/leads/:id` | حذف یک سرنخ با شناسه |

---

## ۳. خزنده و استخراج هوشمند

| متد | مسیر | بدنه درخواست |
| --- | --- | --- |
| `POST` | `/api/v1/scrape/topic` | `{ "topic": "کابینت", "city": "تهران", "sources": ["iran-tejarat", "niyazban"], "maxPages": 10 }` |
| `POST` | `/api/v1/scrape/url` | `{ "url": "https://example.com/...", "name": "پروژه سفارشی", "keywords": ["فروش"], "maxPages": 5 }` |
| `GET` | `/api/v1/scrape/runs` | لیست تمام اجراهای خزنده و پیشرفت آن‌ها |
| `GET` | `/api/v1/scrape/runs/:id` | وضعیت دقیق یک اجرا |
| `POST` | `/api/v1/scrape/runs/:id/cancel` | لغو اجرای در حال انجام |

---

## ۴. کنترل مرورگر Chrome و افزونه

| متد | مسیر | توضیح / بدنه |
| --- | --- | --- |
| `GET` | `/api/v1/browser/status` | وضعیت اتصال `WebSocket` افزونه و کارهای جاری مرورگر |
| `POST` | `/api/v1/browser/command` | `{ "action": "search", "payload": { "source": "divar", "topic": "مبلمان", "city": "city:tehran", "limit": 20 } }` |

اکشن‌های مجاز `browser/command`: `status`, `login-status`, `login`, `search`, `reveal-contact`, `capture-business`, `stop`, `resume`, `focus`.

---

## ۵. اتوماسیون پیام‌رسان‌ها (`whatsapp`, `telegram`, `eitaa`, `bale`, `rubika`)

| متد | مسیر | توضیح / بدنه |
| --- | --- | --- |
| `GET` | `/api/v1/outreach/platforms` | وضعیت باز بودن و لاگین همه ۵ پیام‌رسان |
| `POST` | `/api/v1/outreach/browser/:platform/open` | باز کردن پنجره مرورگر پیام‌رسان (`whatsapp`, `telegram`, `eitaa`, `bale`, `rubika`) برای ورود |
| `POST` | `/api/v1/outreach/send-one` | ارسال فوری یک پیام تکی با پشتیبانی از متغیرها و `Spintax` |
| `GET` | `/api/v1/outreach/campaigns` | لیست کمپین‌های ارسال گروهی |
| `POST` | `/api/v1/outreach/campaigns` | ساخت و شروع کمپین گروهی با تاخیر انسانی |
| `GET` | `/api/v1/outreach/campaigns/:id` | دریافت جزئیات صف و وضعیت تک‌تک شماره‌ها |
| `POST` | `/api/v1/outreach/campaigns/:id/start` | شروع یا ادامه کمپین |
| `POST` | `/api/v1/outreach/campaigns/:id/pause` | مکث کمپین |
| `POST` | `/api/v1/outreach/campaigns/:id/cancel` | لغو کمپین |

### نمونه درخواست ارسال گروهی (`POST /api/v1/outreach/campaigns`)
```json
{
  "name": "کمپین معرفی پاییزه",
  "platform": "whatsapp",
  "templateBody": "{سلام|درود} {نام} عزیز در {شهر}، کاتالوگ جدید آماده است.",
  "recipients": [
    { "phone": "09123456789", "title": "فروشگاه آلفا", "city": "تهران" },
    { "phone": "09351112233", "title": "کلینیک بهار", "city": "شیراز" }
  ],
  "minDelayMs": 18000,
  "maxDelayMs": 35000,
  "batchSize": 15,
  "batchPauseMs": 90000,
  "dailyLimit": 80,
  "autoStart": true
}
```
