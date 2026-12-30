import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, FileSpreadsheet, LoaderCircle, MessageCircle, ShieldCheck, Sparkles, X } from 'lucide-react';
import {
  DEFAULT_PRICE_DISPLAY,
  PLAN_CATALOG,
  PLAN_ORDER,
  buildPersianPurchaseMessage,
  buildSalesChannelLink,
  type PlanId,
  type SalesChannelConfig,
} from '../shared/plans';
import { APP_VERSION } from '../shared/app-version';
import type { LicenseSnapshot } from './LicenseGateView';

export type UpgradeContext = {
  reason?: string;
  initialPlan?: PlanId;
  intent?: 'upgrade' | 'trial' | 'renew';
  sampleExportUrl?: string;
  sampleExportLabel?: string;
};

export default function UpgradeModal({
  open,
  license,
  context,
  onClose,
  onToast,
}: {
  open: boolean;
  license: LicenseSnapshot | null;
  context: UpgradeContext;
  onClose: () => void;
  onToast?: (kind: 'ok' | 'error', text: string) => void;
}) {
  const [selectedPlan, setSelectedPlan] = useState<PlanId>(context.initialPlan ?? 'basic');
  const [intent, setIntent] = useState<'upgrade' | 'trial' | 'renew'>(context.intent ?? 'upgrade');
  const [trialDays, setTrialDays] = useState<7 | 14>(7);
  const [customerName, setCustomerName] = useState(license?.customer && license.customer !== 'محیط توسعه' ? license.customer : '');
  const [salesConfig, setSalesConfig] = useState<SalesChannelConfig | null>(null);
  const [copied, setCopied] = useState(false);
  const [stubMessage, setStubMessage] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelectedPlan(context.initialPlan ?? 'basic');
    setIntent(context.intent ?? 'upgrade');
    setStubMessage('');
    let alive = true;
    setLoading(true);
    void fetch('/api/billing/plans')
      .then((r) => r.json())
      .then((data) => {
        if (alive && data?.salesConfig) setSalesConfig(data.salesConfig as SalesChannelConfig);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [open, context.initialPlan, context.intent]);

  if (!open) return null;

  const purchaseMessage = buildPersianPurchaseMessage({
    intent,
    plan: intent === 'trial' ? 'trial' : selectedPlan,
    customerName,
    hwidHash: license?.hwidHash,
    hwidCode: license?.hwidCode,
    version: APP_VERSION,
    trialDays,
  });

  const telegramHref = salesConfig?.telegramUrl ? buildSalesChannelLink(salesConfig.telegramUrl, purchaseMessage) : '';
  const whatsappHref = salesConfig?.whatsappUrl ? buildSalesChannelLink(salesConfig.whatsappUrl, purchaseMessage) : '';

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(purchaseMessage);
      setCopied(true);
      onToast?.('ok', 'متن درخواست خرید/تست آماده کپی شد! آن را برای تیم فروش ارسال کنید.');
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      onToast?.('error', 'مرورگر اجازه کپی نداد؛ متن را دستی انتخاب و کپی کنید.');
    }
  };

  const testPaymentStub = async () => {
    try {
      const res = await fetch('/api/billing/checkout-stub', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ plan: selectedPlan, customerName }),
      });
      const data = await res.json().catch(() => ({}));
      setStubMessage(data.messageFa || 'درگاه پرداخت آنلاین هنوز متصل نشده است؛ از ارسال پیام به فروش استفاده کنید.');
    } catch {
      setStubMessage('درگاه پرداخت آنلاین فعلاً غیرفعال است؛ از کانال فروش استفاده کنید.');
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="ارتقای پلن و درخواست لایسنس">
      <div className="modal-card upgrade-modal-card">
        <header className="modal-head">
          <div>
            <h3><Sparkles size={19} /> ارتقا و انتخاب پلن رادار سرنخ</h3>
            <p>{context.reason || 'بدون از دست رفتن داده‌ها، سرنخ‌ها یا تنظیمات فعلی.'}</p>
          </div>
          <button type="button" className="icon-btn" aria-label="بستن" onClick={onClose}>
            <X size={19} />
          </button>
        </header>

        {context.sampleExportUrl && (
          <div className="upgrade-sample-callout">
            <FileSpreadsheet size={18} />
            <span>می‌خواهید اول کیفیت خروجی را بررسی کنید؟</span>
            <a className="ghost-button" href={context.sampleExportUrl} download>
              {context.sampleExportLabel || 'دانلود نمونه ۲۵ ردیفی'}
            </a>
          </div>
        )}

        <div className="upgrade-plan-grid">
          {PLAN_ORDER.map((planId) => {
            const plan = PLAN_CATALOG[planId];
            const active = (intent === 'trial' && planId === 'trial') || (intent !== 'trial' && selectedPlan === planId);
            return (
              <button
                key={plan.id}
                type="button"
                className={`upgrade-plan-card ${active ? 'selected' : ''}`}
                onClick={() => {
                  if (plan.id === 'trial') {
                    setIntent('trial');
                    setSelectedPlan('trial');
                  } else {
                    setIntent('upgrade');
                    setSelectedPlan(plan.id);
                  }
                }}
              >
                <div className="upgrade-plan-top">
                  <strong>{plan.labelFa}</strong>
                  <span className="status-pill completed">{plan.badgeFa}</span>
                </div>
                <div className="upgrade-plan-price">{plan.id === 'trial' ? plan.priceDisplay : DEFAULT_PRICE_DISPLAY}</div>
                <small>{plan.taglineFa}</small>
                <ul>
                  {plan.highlightsFa.map((h) => (
                    <li key={h}><Check size={13} /> {h}</li>
                  ))}
                </ul>
              </button>
            );
          })}
        </div>

        <div className="upgrade-request-box">
          <div className="form-row">
            <label>
              <span>نام شما یا نام کسب‌وکار</span>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="مثلاً فروشگاه آلفا"
              />
            </label>
            {intent === 'trial' && (
              <label>
                <span>مدت لایسنس آزمایشی</span>
                <select value={trialDays} onChange={(e) => setTrialDays(Number(e.target.value) === 14 ? 14 : 7)}>
                  <option value={7}>۷ روزه رایگان (پیشنهادی)</option>
                  <option value={14}>۱۴ روزه رایگان</option>
                </select>
              </label>
            )}
          </div>

          <label style={{ display: 'grid', gap: 6, marginTop: 10 }}>
            <span>پیام آماده ارسال به فروش (شامل HWID سخت‌افزار شما)</span>
            <textarea rows={5} readOnly value={purchaseMessage} />
          </label>

          {loading && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, opacity: 0.75, marginTop: 8 }}>
              <LoaderCircle size={14} className="spin" /> در حال دریافت کانال‌های فروش…
            </div>
          )}

          {stubMessage && (
            <div className="form-error" role="status" style={{ marginTop: 10 }}>
              <ShieldCheck size={16} /> <span>{stubMessage}</span>
            </div>
          )}

          <div className="page-actions" style={{ marginTop: 14, flexWrap: 'wrap' }}>
            <button type="button" className="primary-button" onClick={() => void copyMessage()}>
              {copied ? <Check size={16} /> : <Copy size={16} />}
              {copied ? 'پیام کپی شد!' : 'کپی درخواست و ارسال به فروش'}
            </button>
            {telegramHref && (
              <a className="ghost-button" href={telegramHref} target="_blank" rel="noopener noreferrer">
                <MessageCircle size={16} /> ارسال در تلگرام <ExternalLink size={13} />
              </a>
            )}
            {whatsappHref && (
              <a className="ghost-button" href={whatsappHref} target="_blank" rel="noopener noreferrer">
                <MessageCircle size={16} /> ارسال در واتساپ <ExternalLink size={13} />
              </a>
            )}
            <button type="button" className="text-button" onClick={() => void testPaymentStub()}>
              وضعیت پرداخت آنلاین
            </button>
          </div>
          {salesConfig?.phone && (
            <small style={{ display: 'block', marginTop: 8, opacity: 0.8 }}>
              تماس مستقیم با فروش: <b dir="ltr">{salesConfig.phone}</b>
            </small>
          )}
        </div>
      </div>
    </div>
  );
}
