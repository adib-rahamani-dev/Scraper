# راهنمای عملیات انتشار (Release Ops) و تمرین بازگشت (Rollback Drill)

این سند فرایند استاندارد انتشار نسخه‌های جدید **رادار سرنخ** را شرح می‌دهد.

## ۱) چک‌لیست پیش از انتشار
1. سبز بودن کامل پایپ‌لاین GitHub Actions (`CI / verify`: بررسی افزونه، `typecheck`، کل تست‌ها، `build`).
2. امضای دیجیتال **Authenticode** باینری‌های ویندوزی روی runner ویندوز (در حالت `LEAD_RADAR_RELEASE_BUILD=1` انتشار بدون امضا مسدود است).
3. تولید خلاصه تغییرات از کامیت‌ها:
   ```bash
   node scripts/release-ops.mjs changelog 25
   ```
4. بازبینی متن فارسی تغییرات برای نمایش قبل از نصب در پنل مشتری.
5. تعیین درصد انتشار مرحله‌ای (Staged Rollout): ابتدا `10%`، سپس پس از ۲۴ ساعت پایش بسته‌های پشتیبانی، `50%` و در نهایت `100%`.
6. به‌روزرسانی اجباری (`forceUpdate: true`) **صرفاً برای آسیب‌پذیری‌های امنیتی بحرانی** و همراه با متن هشدار فارسی مجاز است.

## ۲) تمرین بازگشت خودکار (Rollback Drill)
1. یک نسخهٔ آزمایشی در مسیر staging بسازید که شامل `current-app.txt`، `apps/<oldBuild>`، `apps/<newBuild>`، `data/lead-radar.db`، `data/license.lic` و `profiles/` باشد.
2. تست خودکار بازگشت را اجرا کنید:
   ```bash
   npx vitest run --config vitest.config.ts tests/update-rollback.test.ts
   ```
3. تأیید کنید که پس از شبیه‌سازی قطع آپدیت:
   - `current-app.txt` به `oldBuild` برگشته است.
   - `extension/` و `data/lead-radar.db` از بکاپ بازیابی شده‌اند.
   - `data/license.lic` و `profiles/` بدون هیچ تغییری حفظ شده‌اند.
