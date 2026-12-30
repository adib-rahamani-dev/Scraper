import { useState } from 'react';
import {
  ArrowLeft, ArrowRight, CheckCircle2, Compass, LoaderCircle,
  MessageCircle, Radar, ShieldCheck, Sparkles, X,
} from 'lucide-react';
import { ONBOARDING_GOALS, type OnboardingGoal } from '../shared/demo-dataset';

export default function OnboardingWizard({
  open,
  onClose,
  onSeeded,
  onStartRealSearch,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  onSeeded: () => void;
  onStartRealSearch: (topic: string, city: string) => void;
  onToast?: (kind: 'ok' | 'error', text: string) => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [city, setCity] = useState('تهران');
  const [category, setCategory] = useState('فروشگاه و خدمات تجاری');
  const [goal, setGoal] = useState<OnboardingGoal>('find-customers');
  const [busy, setBusy] = useState(false);
  const [seededCount, setSeededCount] = useState<number | null>(null);
  const [approvedMessage, setApprovedMessage] = useState(false);

  const selectedGoalMeta = ONBOARDING_GOALS.find((g) => g.id === goal) ?? ONBOARDING_GOALS[0]!;
  const [draftMessage, setDraftMessage] = useState(selectedGoalMeta.suggestedTemplate);

  if (!open) return null;

  const chooseGoal = (nextGoal: OnboardingGoal) => {
    setGoal(nextGoal);
    const meta = ONBOARDING_GOALS.find((g) => g.id === nextGoal);
    if (meta) setDraftMessage(meta.suggestedTemplate);
  };

  const loadDemoData = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/onboarding/seed-demo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ city, category, goal }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'بارگذاری داده نمونه انجام نشد.');
      setSeededCount(Number(data.inserted ?? data.totalDemo ?? 10));
      onSeeded();
      onToast?.('ok', '۱۰ سرنخ نمونه (غیرواقعی) برای تست سریع بارگذاری شد.');
      setStep(3);
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'خطا در ساخت داده نمونه.');
    } finally {
      setBusy(false);
    }
  };

  const finishWizard = async () => {
    setBusy(true);
    try {
      await fetch('/api/onboarding/state', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ completed: true, city, category, goal, firstMessageApproved: approvedMessage }),
      });
      onClose();
      onToast?.('ok', 'راه‌اندازی اولیه کامل شد! همه‌چیز آماده شروع کار است.');
    } catch {
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const previewRendered = draftMessage
    .replaceAll('{نام}', `مجموعه ${category || 'نمونه'}`)
    .replaceAll('{شهر}', city || 'تهران')
    .replaceAll('{دسته}', category || 'خدمات تجاری');

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="راهنمای شروع سریع رادار سرنخ">
      <div className="modal-card onboarding-wizard-card">
        <header className="modal-head">
          <div>
            <h3><Compass size={19} /> شروع سریع در ۴ قدم ساده</h3>
            <p>بدون نیاز به دانش فنی؛ شهر، صنف و هدف خود را انتخاب کنید تا اولین سرنخ‌ها و پیام آماده شود.</p>
          </div>
          <button type="button" className="icon-btn" aria-label="بستن" onClick={onClose}>
            <X size={19} />
          </button>
        </header>

        <div className="onboarding-stepper" role="tablist" aria-label="مراحل راه‌اندازی">
          {[
            [1, 'شهر و هدف'],
            [2, '۱۰ سرنخ اول'],
            [3, 'تأیید پیام اول'],
            [4, 'ورود به داشبورد'],
          ].map(([num, label]) => (
            <button
              key={num}
              type="button"
              role="tab"
              aria-selected={step === num}
              className={`onboarding-step-pill ${step === num ? 'active' : step > (num as number) ? 'done' : ''}`}
              onClick={() => setStep(num as 1 | 2 | 3 | 4)}
            >
              <span>{(num as number).toLocaleString('fa-IR')}</span>
              <b>{label}</b>
            </button>
          ))}
        </div>

        {step === 1 && (
          <div className="onboarding-step-body">
            <div className="form-row">
              <label>
                <span>شهر هدف</span>
                <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="مثلاً تهران، مشهد، اصفهان" />
              </label>
              <label>
                <span>صنف یا موضوع کسب‌وکار</span>
                <input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="مثلاً کلینیک دندانپزشکی، املاک، لوازم یدکی" />
              </label>
            </div>
            <div style={{ marginTop: 14 }}>
              <span style={{ display: 'block', marginBottom: 8, fontSize: 13 }}>هدف اصلی شما چیست؟</span>
              <div className="onboarding-goal-grid">
                {ONBOARDING_GOALS.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className={`onboarding-goal-card ${goal === g.id ? 'selected' : ''}`}
                    onClick={() => chooseGoal(g.id)}
                  >
                    <strong>{g.labelFa}</strong>
                    <small>{g.descriptionFa}</small>
                  </button>
                ))}
              </div>
            </div>
            <div className="onboarding-footer">
              <button type="button" className="primary-button" onClick={() => setStep(2)}>
                مرحله بعد <ArrowLeft size={16} />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="onboarding-step-body">
            <h4>چطور می‌خواهید ۱۰ سرنخ اول را ببینید؟</h4>
            <p style={{ opacity: 0.85 }}>
              برای آشنایی سریع با پنل، می‌توانید همین الان <b>۱۰ سرنخ نمونه (غیرواقعی)</b> بارگذاری کنید یا مستقیماً اولین جست‌وجوی واقعی را بزنید.
            </p>
            <div className="onboarding-choice-grid">
              <div className="onboarding-choice-card">
                <Sparkles size={22} />
                <strong>بارگذاری فوری ۱۰ سرنخ نمونه (حالت دمو)</strong>
                <p>شماره‌های آزمایشی و غیرقابل ارسال هستند و هر زمان بخواهید با یک کلیک پاک می‌شوند و وارد خروجی Excel نمی‌شوند.</p>
                <button type="button" className="primary-button" disabled={busy} onClick={() => void loadDemoData()}>
                  {busy ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}
                  دیدن ۱۰ سرنخ نمونه
                </button>
              </div>
              <div className="onboarding-choice-card">
                <Radar size={22} />
                <strong>شروع جست‌وجوی واقعی در منابع عمومی</strong>
                <p>جست‌وجو در ایران‌تجارت و نیازبان برای «{category}» در «{city}» با رعایت ریت‌لیمیت ایمن (۱۵ ثانیه تاخیر).</p>
                <button
                  type="button"
                  className="ghost-button"
                  onClick={() => {
                    onStartRealSearch(category, city);
                    setStep(3);
                  }}
                >
                  <Radar size={16} /> اجرای جست‌وجوی واقعی
                </button>
              </div>
            </div>
            <div className="onboarding-footer">
              <button type="button" className="ghost-button" onClick={() => setStep(1)}>
                <ArrowRight size={16} /> قبلی
              </button>
              <button type="button" className="ghost-button" onClick={() => setStep(3)}>
                رد کردن و رفتن به پیش‌نمایش پیام <ArrowLeft size={16} />
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="onboarding-step-body">
            <h4><MessageCircle size={17} /> پیش‌نمایش و تأیید انسانی اولین پیام</h4>
            <p style={{ opacity: 0.85 }}>
              در رادار سرنخ هیچ پیام اولی بدون بررسی و تأیید انسانی ارسال نمی‌شود. متن پیشنهادی بر اساس هدف «{selectedGoalMeta.labelFa}»:
            </p>
            <textarea rows={4} value={draftMessage} onChange={(e) => setDraftMessage(e.target.value)} style={{ width: '100%' }} />
            <div className="chat-preview-bubble" style={{ marginTop: 10 }}>
              <small>نمونه پیام نهایی:</small>
              <p>{previewRendered}</p>
            </div>
            <label className="backoff-toggle" style={{ marginTop: 10 }}>
              <input type="checkbox" checked={approvedMessage} onChange={(e) => setApprovedMessage(e.target.checked)} />
              <span>این پیش‌نویس را بررسی کردم؛ می‌دانم شماره‌های حالت دمو و لیست سیاه هرگز پیام نمی‌گیرند.</span>
            </label>
            <div className="onboarding-footer">
              <button type="button" className="ghost-button" onClick={() => setStep(2)}>
                <ArrowRight size={16} /> قبلی
              </button>
              <button type="button" className="primary-button" onClick={() => setStep(4)}>
                ادامه به جمع‌بندی <ArrowLeft size={16} />
              </button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="onboarding-step-body">
            <div className="trust-proof-result ok" role="status">
              <strong><CheckCircle2 size={18} /> همه چیز برای شروع مشتری‌یابی حرفه‌ای آماده است!</strong>
              <ul style={{ margin: '10px 0 0', paddingInlineStart: 20, lineHeight: 1.9 }}>
                <li>شهر و صنف هدف: <b>{city} — {category}</b></li>
                <li>سرنخ‌های نمونه بارگذاری‌شده: <b>{seededCount !== null ? `${seededCount.toLocaleString('fa-IR')} مورد (قابل حذف)` : 'انتخاب جست‌وجوی واقعی'}</b></li>
                <li>ایمنی حساب: <b>قفل حداقل ۳۰ ثانیه، حداکثر ۲۰ درخواست/ساعت، تأیید انسانی پیام اول</b></li>
                <li>حریم خصوصی: <b>تمام داده‌ها ۱۰۰٪ روی همین رایانه باقی می‌مانند</b></li>
              </ul>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 12, fontSize: 12.5, opacity: 0.85 }}>
              <ShieldCheck size={16} /> هر زمان می‌توانید از بخش «مرکز راهنما» یا دکمه «شروع سریع» دوباره این مراحل را ببینید.
            </div>
            <div className="onboarding-footer">
              <button type="button" className="ghost-button" onClick={() => setStep(3)}>
                <ArrowRight size={16} /> قبلی
              </button>
              <button type="button" className="primary-button" disabled={busy} onClick={() => void finishWizard()}>
                {busy ? <LoaderCircle size={16} className="spin" /> : <CheckCircle2 size={16} />}
                ورود به داشبورد
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
