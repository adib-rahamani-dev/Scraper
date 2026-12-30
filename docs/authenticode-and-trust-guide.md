# راهنمای امضای دیجیتال ویندوز (Authenticode) و اعتماد مشتری

وقتی نصاب ویندوزی (`LeadRadar-Setup-*.exe`) بدون امضای دیجیتال منتشر می‌شود، ویندوز دیفندر و **Microsoft SmartScreen** هشدار «Windows protected your PC / Unknown publisher» نشان می‌دهند. برای مشتری غیرفنی ایرانی، این هشدار یکی از بزرگ‌ترین موانع خرید است.

> این مخزن هیچ گواهی امضا، فایل `.pfx` یا رمزی را داخل گیت ذخیره نمی‌کند. اسکریپت [`scripts/sign-windows-binaries.mjs`](../scripts/sign-windows-binaries.mjs) طوری طراحی شده که در بیلدهای انتشار (`LEAD_RADAR_RELEASE_BUILD=1`) بدون گواهی معتبر **به‌صورت صریح خطا دهد (fail loudly)** و اجازهٔ انتشار فایل بدون امضا را ندهد.

---

## ۱. گزینه‌های تهیه گواهی Code Signing و هزینه‌های تقریبی

> **توجه:** قیمت‌ها و شرایط دسترسی ممکن است بسته به نرخ ارز، تحریم‌ها و شرکت ارائه‌دهنده تغییر کند. پیش از خرید حتماً استعلام به‌روز بگیرید.

| گزینه | اعتماد SmartScreen | هزینهٔ سالانه تقریبی | نحوهٔ نگهداری کلید | مناسب برای |
| --- | --- | --- | --- | --- |
| **OV Code Signing** (مثل DigiCert / Sectigo / SSL.com) | به‌تدریج پس از دانلود و اعتبارسنجی | حدود \$200 تا \$450 در سال | توکن سخت‌افزاری USB (الزام CA/B Forum از ۲۰۲۳) یا Cloud HSM | شروع فروش جدی با هزینه متعادل |
| **EV Code Signing** | سریع‌ترین مسیر اعتبار و کاهش هشدار SmartScreen | حدود \$350 تا \$700 در سال | توکن سخت‌افزاری FIPS یا Cloud HSM | فروش پرتیراژ و مشتریان سازمانی |
| **Azure Trusted Signing** | اعتبار بالا روی اکوسیستم مایکروسافت | اشتراک ماهانه (حدود \$10/ماه در برخی مناطق مجاز) | کاملاً ابری (نیاز به احراز هویت شرکتی در مناطق پشتیبانی‌شده) | تیم‌های بین‌المللی با حساب رسمی غیرتحریمی |
| **واسطه / شرکت ثبت‌شده خارج از کشور** | وابسته به نوع OV/EV | هزینهٔ گواهی + کارمزد شرکت واسط | تحویل روی Cloud HSM (مثل SSL.com eSigner) | کسب‌وکارهای داخل ایران که نیاز به احراز هویت دارند |

### نکات مهم برای مالک در ایران
- اکثر CAهای معتبر بین‌المللی (DigiCert، Sectigo، GlobalSign) به‌طور مستقیم به آدرس/مدارک ایران گواهی صادر نمی‌کنند؛ معمولاً از طریق **شخصیت حقوقی/نماینده رسمی ثبت‌شده در خارج از کشور** یا سرویس‌های واسط معتبر اقدام می‌شود.
- از خرداد ۱۴۰۲ (June 2023) صدور گواهی OV به‌صورت فایل `.pfx` ساده تقریباً متوقف شده و بیشتر CAها **Cloud HSM (امضای ابری)** یا **توکن سخت‌افزاری** می‌دهند. اسکریپت ما هر دو حالت **Certificate Store (Thumbprint/Subject)** و **PFX موقت از Secret Store** را پشتیبانی می‌کند.
- **هرگز** گواهی Self-Signed را برای فروش به مشتری استفاده نکنید؛ Self-Signed برای SmartScreen ویندوز اعتباری ندارد.

---

## ۲. متغیرهای محیطی امن (Secret Store / CI Secrets)

اسکریپت `scripts/sign-windows-binaries.mjs` هیچ رمزی را در کد یا لاگ ذخیره نمی‌کند. روی سیستم بیلد ویندوز یا GitHub Actions Secrets یکی از دو روش زیر را تنظیم کنید:

### روش الف — Windows Certificate Store / Cloud HSM (پیشنهادی)
```powershell
$env:LEAD_RADAR_RELEASE_BUILD = "1"
$env:LEAD_RADAR_SIGN_THUMBPRINT = "<SHA1-THUMBPRINT-FROM-CERT-STORE>"
# یا به‌جای Thumbprint:
# $env:LEAD_RADAR_SIGN_SUBJECT = "Your Legal Publisher Name"
# اختیاری:
# $env:LEAD_RADAR_SIGN_TIMESTAMP_URL = "http://timestamp.digicert.com"
# $env:LEAD_RADAR_SIGNTOOL_PATH = "C:\Program Files (x86)\Windows Kits\10\bin\...\x64\signtool.exe"
```

### روش ب — فایل یا Base64 موقت PFX (فقط از Secret Store، هرگز Commit نشود)
```powershell
$env:LEAD_RADAR_RELEASE_BUILD = "1"
$env:LEAD_RADAR_SIGN_PFX_BASE64 = "<BASE64-FROM-SECRET-STORE>"
# یا مسیر فایل محلی خارج از مخزن:
# $env:LEAD_RADAR_SIGN_PFX_PATH = "C:\Secrets\codesign.pfx"
$env:LEAD_RADAR_SIGN_PFX_PASSWORD = "<PASSWORD-FROM-SECRET-STORE>"
```
در حالت `LEAD_RADAR_SIGN_PFX_BASE64`، فایل موقت با مجوز محدود در پوشهٔ Temp سیستم‌عامل ساخته می‌شود و بلافاصله در بلوک `finally` حذف می‌گردد.

---

## ۳. رفتار محافظتی در بیلد توسعه و انتشار

- **بیلد انتشار (`LEAD_RADAR_RELEASE_BUILD=1`):** اگر اطلاعات امضا وجود نداشته باشد، اسکریپت‌های `package-windows.mjs`، `finalize-windows.mjs` و `publish-update-release.mjs` **حتماً متوقف می‌شوند** (حتی اگر `--allow-unsigned-dev` داده شود).
- **بیلد توسعه محلی:** برای تست روی ویندوز خودتان قبل از خرید گواهی، می‌توانید به‌صورت صریح فلگ `--allow-unsigned-dev` یا `LEAD_RADAR_ALLOW_UNSIGNED_DEV=1` بدهید؛ در این حالت فایل `package-report.json` مقدار `"authenticodeSigned": false` می‌گیرد و اسکریپت `publish-update-release.mjs` اجازهٔ انتشار عمومی آن را نمی‌دهد.

---

## ۴. چک‌لیست تأیید پس از خرید گواهی

1. بررسی کنید `signtool verify /pa /v LeadRadar-Setup-*.exe` خروجی `Successfully verified` بدهد.
2. روی یک ویندوز تمیز، Properties فایل نصاب را باز کنید و تب **Digital Signatures** را ببینید.
3. فایل `package-report.json` باید `"authenticodeSigned": true` داشته باشد.
4. فایل `SHA256.txt` را پس از امضا تولید و در صفحهٔ دانلود منتشر کنید.
