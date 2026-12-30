import { AlertTriangle, Clock, Sparkles } from 'lucide-react';
import type { LicenseSnapshot } from './LicenseGateView';

export default function TrialBanner({
  license,
  onUpgrade,
}: {
  license: LicenseSnapshot | null;
  onUpgrade: (reason?: string) => void;
}) {
  if (!license || !license.valid) return null;

  const isTrial = license.normalizedPlan === 'trial' || license.plan === 'trial';
  const days = license.daysRemaining;
  const expiringSoon = days !== null && days <= 7;

  if (!isTrial && !expiringSoon) return null;

  return (
    <div
      className={`trial-countdown-banner ${expiringSoon ? 'expiring' : ''}`}
      role="status"
      aria-label="وضعیت دوره آزمایشی یا اعتبار لایسنس"
    >
      <div className="trial-countdown-info">
        {expiringSoon ? <AlertTriangle size={17} /> : <Clock size={17} />}
        <span>
          {isTrial ? (
            <>
              <strong>دوره آزمایشی فعال</strong> —{' '}
              {days === null
                ? 'دارای محدودیت خروجی نمونه ۲۵ ردیفی'
                : days <= 0
                  ? 'کمتر از ۱ روز تا پایان دوره آزمایشی باقی مانده است!'
                  : `${days.toLocaleString('fa-IR')} روز از دوره آزمایشی باقی مانده است (خروجی نمونه تا ۲۵ ردیف).`}
            </>
          ) : (
            <>
              <strong>هشدار تمدید لایسنس:</strong> فقط {(days ?? 0).toLocaleString('fa-IR')} روز تا پایان اعتبار باقی مانده است.
            </>
          )}
        </span>
      </div>
      <button
        type="button"
        className="primary-button trial-upgrade-btn"
        onClick={() =>
          onUpgrade(
            isTrial
              ? 'برای خروجی نامحدود Excel/CSV و دسترسی کامل به همه ابزارها، نسخه خود را ارتقا دهید.'
              : 'برای جلوگیری از توقف سرویس، درخواست تمدید لایسنس را ارسال کنید.',
          )
        }
      >
        <Sparkles size={15} /> {isTrial ? 'ارتقا به نسخه کامل' : 'تمدید لایسنس'}
      </button>
    </div>
  );
}
