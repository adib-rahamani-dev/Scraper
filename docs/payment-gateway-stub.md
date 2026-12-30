# مستندات Stub درگاه پرداخت (Payment Gateway Stub)

طبق تصمیم مالک محصول، در نسخهٔ فعلی **هیچ درگاه پرداخت واقعی** (زرین‌پال، زیبال، آیدی‌پی، استرایپ یا کارت‌به‌کارت خودکار) متصل نشده است.

فرآیند فروش فعلی به‌صورت شفاف و بدون قیمت ساختگی پیاده‌سازی شده است:
1. قیمت پلن‌ها به‌صورت **«استعلام قیمت / گفتگو با فروش»** نمایش داده می‌شود.
2. مشتری از داخل پنجره ارتقا (`UpgradeModal`) یا صفحه فعال‌سازی (`LicenseGateScreen`) یک درخواست خرید یا لایسنس آزمایشی ۷/۱۴ روزه با متن آماده فارسی شامل پلن، نام و `LRHW-...` می‌سازد.
3. ماژول [`src/shared/payment-stub.ts`](../src/shared/payment-stub.ts) و مسیر `POST /api/billing/checkout-stub` صرفاً قرارداد (interface) آماده برای اتصال آینده هستند و صریحاً کد `PAYMENT_GATEWAY_NOT_CONFIGURED` برمی‌گردانند.

## گزینه‌های پیشنهادی هنگام تصمیم‌گیری مالک برای اتصال درگاه
- **درگاه ریالی (زرین‌پال / زیبال / نکست‌پی):** مناسب فروش داخلی با اینماد و تاییدیه بانکی.
- **پرداخت دستی (کارت‌به‌کارت + ارسال رسید در تلگرام/واتساپ):** سریع‌ترین روش برای شروع فروش اولیه بدون هزینه راه‌اندازی.
- **درگاه ارزی (Stripe / LemonSqueezy / کریپتو):** فقط در صورت فروش بین‌المللی.

## قرارداد پیشنهادی برای پیاده‌سازی واقعی در آینده
```ts
export interface LivePaymentAdapter {
  createSession(req: { orderId: string; plan: PlanId; amountRial: number; callbackUrl: string }): Promise<{ redirectUrl: string; authority: string }>;
  verifyTransaction(params: { authority: string; amountRial: number }): Promise<{ paid: boolean; refId?: string }>;
}
```
پس از تایید تراکنش روی سرور (هرگز سمت کلاینت!)، کلید لایسنس متصل به `HWID` صادر و در پنل ادمین ذخیره شود.
