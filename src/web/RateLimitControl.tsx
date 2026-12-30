import React, { useEffect, useRef, useState } from 'react';
import {
  Sliders, Shield, Scale, Check, RefreshCw, AlertTriangle,
  Clock, Layers, Lock, Cpu, Activity, Sparkles, ChevronDown, Gauge,
} from 'lucide-react';
import type { RateLimitConfig, SourceQuotaStatus } from '../shared/types';
import { browserCommand } from './browser-bridge';

const SOURCE_LABELS: Record<string, string> = {
  divar: 'دیوار',
  sheypoor: 'شیپور',
  'google-maps': 'گوگل مپ',
  neshan: 'نشان',
  balad: 'بلد',
  avval: 'کتاب اول',
  'iran-tejarat': 'ایران تجارت',
  niyazban: 'نیازبان',
};

const PUBLIC_HTML_SOURCES = new Set(['iran-tejarat', 'niyazban']);

const DEFAULT_CONFIG: RateLimitConfig = {
  crawlDelayMs: 15_000,
  crawlJitterMs: 2_000,
  maxConcurrency: 1,
  maxPagesPerJob: 30,
  browserIntervalMs: 30_000,
  hourlyBrowserLimit: 20,
  maxBrowserAds: 20,
  adaptiveBackoff: true,
  maxLoginAttempts: 5,
  lockoutMinutes: 5,
  perSourceLimits: {},
};

const PRESETS: Record<'standard' | 'conservative' | 'safe', RateLimitConfig> = {
  standard: {
    crawlDelayMs: 15_000,
    crawlJitterMs: 2_000,
    maxConcurrency: 2,
    maxPagesPerJob: 40,
    browserIntervalMs: 30_000,
    hourlyBrowserLimit: 20,
    maxBrowserAds: 20,
    adaptiveBackoff: true,
    maxLoginAttempts: 5,
    lockoutMinutes: 5,
    perSourceLimits: {},
  },
  conservative: {
    crawlDelayMs: 30_000,
    crawlJitterMs: 4_000,
    maxConcurrency: 1,
    maxPagesPerJob: 25,
    browserIntervalMs: 45_000,
    hourlyBrowserLimit: 15,
    maxBrowserAds: 15,
    adaptiveBackoff: true,
    maxLoginAttempts: 5,
    lockoutMinutes: 10,
    perSourceLimits: {},
  },
  safe: {
    crawlDelayMs: 45_000,
    crawlJitterMs: 6_000,
    maxConcurrency: 1,
    maxPagesPerJob: 15,
    browserIntervalMs: 60_000,
    hourlyBrowserLimit: 10,
    maxBrowserAds: 10,
    adaptiveBackoff: true,
    maxLoginAttempts: 3,
    lockoutMinutes: 15,
    perSourceLimits: {},
  },
};

type TelemetryState = {
  crawler?: { activeJobsCount: number; pendingJobsCount: number; sources: Record<string, { lastRequestAt: number; backoffCount: number; pagesFetched: number }> };
  extensionSources: SourceQuotaStatus[];
  extensionConnected: boolean;
};

export default function RateLimitControl({ onSaved, standalone = false }: { onSaved?: () => void; standalone?: boolean }) {
  const [config, setConfig] = useState<RateLimitConfig>(DEFAULT_CONFIG);
  const [telemetry, setTelemetry] = useState<TelemetryState>({ extensionSources: [], extensionConnected: false });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState('');
  const [error, setError] = useState('');
  const [perSourceOpen, setPerSourceOpen] = useState(false);
  const timerRef = useRef<number | null>(null);
  const scheduleClearSuccess = (ms: number) => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => { setSuccess(''); timerRef.current = null; }, ms);
  };
  useEffect(() => () => { if (timerRef.current !== null) window.clearTimeout(timerRef.current); }, []);

  const loadTelemetry = async () => {
    try {
      const [serverRes, extRes] = await Promise.allSettled([
        fetch('/api/rate-limit/telemetry').then(r => (r.ok ? r.json() : null)),
        browserCommand<{ sources: SourceQuotaStatus[] }>('rate-limit-status').catch(() => null),
      ]);
      const serverPayload = serverRes.status === 'fulfilled' && serverRes.value && typeof serverRes.value === 'object' && !Array.isArray(serverRes.value) ? serverRes.value : null;
      setTelemetry({
        crawler: serverPayload?.crawler,
        extensionSources: extRes.status === 'fulfilled' && Array.isArray(extRes.value?.sources) ? extRes.value.sources : [],
        extensionConnected: extRes.status === 'fulfilled' && Boolean(extRes.value?.sources),
      });
    } catch { /* ignore telemetry poll failures */ }
  };

  const loadSettings = async () => {
    try {
      setLoading(true);
      setError('');
      const res = await fetch('/api/settings/rate-limit');
      if (res.ok) {
        const data = (await res.json()) as RateLimitConfig;
        if (data && typeof data === 'object' && !Array.isArray(data) && typeof data.browserIntervalMs === 'number') {
          setConfig({ ...DEFAULT_CONFIG, ...data, perSourceLimits: data.perSourceLimits ?? {} });
        }
      }
      await loadTelemetry();
    } catch {
      setError('امکان دریافت تنظیمات ریت لیمیت فراهم نشد.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSettings();
    const timer = window.setInterval(() => void loadTelemetry(), 4000);
    return () => window.clearInterval(timer);
  }, []);

  const saveSettings = async (override?: RateLimitConfig) => {
    const toSave = override ?? config;
    try {
      setSaving(true);
      setError('');
      setSuccess('');
      const res = await fetch('/api/settings/rate-limit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(toSave),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'خطا در ثبت تنظیمات');
      }
      const data = (await res.json()) as { ok: boolean; config: RateLimitConfig };
      setConfig({ ...DEFAULT_CONFIG, ...data.config, perSourceLimits: data.config.perSourceLimits ?? {} });
      let syncedExt = false;
      try {
        await browserCommand('configure-rate-limit', { rateLimit: data.config });
        syncedExt = true;
      } catch { /* extension might not be open/connected */ }
      await loadTelemetry();
      setSuccess(syncedExt
        ? 'تنظیمات ایمن ذخیره شد و همزمان در سرور، سرویس همراه و افزونه کروم اعمال گردید.'
        : 'تنظیمات ایمن با موفقیت در دیتابیس محلی و پروسه‌های سرور اعمال شد.');
      onSaved?.();
      scheduleClearSuccess(4500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطای نامشخص در ثبت تنظیمات');
    } finally {
      setSaving(false);
    }
  };

  const applyPreset = (preset: keyof typeof PRESETS) => {
    const presetConfig = { ...PRESETS[preset], perSourceLimits: config.perSourceLimits ?? {} };
    setConfig(presetConfig);
    void saveSettings(presetConfig);
  };

  const updatePerSource = (source: string, field: 'intervalMs' | 'hourlyLimit' | 'maxAds', raw: string) => {
    const next = { ...(config.perSourceLimits ?? {}) };
    const existing = { ...(next[source] ?? {}) };
    if (raw === '') {
      delete existing[field];
    } else {
      const n = Number(raw);
      if (Number.isFinite(n)) existing[field] = field === 'intervalMs' ? n * 1000 : n;
    }
    if (Object.keys(existing).length) next[source] = existing;
    else delete next[source];
    setConfig({ ...config, perSourceLimits: next });
  };

  const currentPreset =
    config.crawlDelayMs === 45_000 && config.browserIntervalMs === 60_000 && config.hourlyBrowserLimit === 10
      ? 'safe'
      : config.crawlDelayMs === 30_000 && config.browserIntervalMs === 45_000 && config.hourlyBrowserLimit === 15
      ? 'conservative'
      : config.crawlDelayMs === 15_000 && config.browserIntervalMs === 30_000 && config.hourlyBrowserLimit === 20
      ? 'standard'
      : 'custom';

  return (
    <section className={`panel rate-limit-card ${standalone ? 'rate-limit-standalone' : ''}`} aria-label="تنظیمات نرخ و محدودیت‌ها">
      <header className="rate-limit-head">
        <div className="rate-limit-title">
          <div className="rate-limit-icon">
            <Sliders size={22} />
          </div>
          <div>
            <h3>مرکز کنترل ریت‌لیمیت و سهمیه‌های ایمن</h3>
            <p>سقف سخت‌گیرانه و محافظتی: حداقل ۳۰ ثانیه فاصله، حداکثر ۲۰ درخواست/ساعت و ۲۰ آگهی/صف برای منابع مرورگری</p>
          </div>
        </div>
        <div className="rate-limit-badge">
          <span className={`preset-pill ${currentPreset}`}>
            {currentPreset === 'standard' && <><Scale size={14} /> استاندارد (حداکثر مجاز)</>}
            {currentPreset === 'conservative' && <><Shield size={14} /> محتاطانه</>}
            {currentPreset === 'safe' && <><Lock size={14} /> فوق‌ایمن</>}
            {currentPreset === 'custom' && <><Sliders size={14} /> شخصی‌سازی‌شده</>}
          </span>
        </div>
      </header>

      {error && (
        <div className="form-error" role="alert">
          <AlertTriangle size={16} />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="rate-limit-success" role="status">
          <Check size={16} />
          <span>{success}</span>
        </div>
      )}

      {/* Live Telemetry Strip */}
      <div className="rate-telemetry-box">
        <div className="rate-telemetry-head">
          <div>
            <strong><Gauge size={16} /> پایش زنده سهمیه و کول‌داون منابع</strong>
            <small>
              {telemetry.crawler
                ? `خزنده سرور: ${telemetry.crawler.activeJobsCount.toLocaleString('fa-IR')} فعال · ${telemetry.crawler.pendingJobsCount.toLocaleString('fa-IR')} در صف`
                : 'پایش زنده موتور استخراج'}
            </small>
          </div>
          <span className="status-pill completed" title="سقف‌های محافظتی قابل دورزدن نیستند">
            <Lock size={13} /> سهمیه غیرقابل‌ریست
          </span>
        </div>

        {telemetry.extensionConnected && telemetry.extensionSources.length > 0 ? (
          <div className="quota-grid">
            {telemetry.extensionSources.map(item => {
              const pct = item.hourlyLimit > 0 ? Math.min(100, Math.round((item.usedInLastHour / item.hourlyLimit) * 100)) : 0;
              const waitSec = Math.ceil(item.nextSlotInMs / 1000);
              return (
                <div className="quota-chip" key={item.source}>
                  <div className="quota-chip-top">
                    <b>{item.label}</b>
                    <span className={waitSec > 0 ? 'cooldown-wait' : 'cooldown-ready'}>
                      {waitSec > 0 ? `${waitSec.toLocaleString('fa-IR')} ثانیه مکث` : 'آماده'}
                    </span>
                  </div>
                  <div className="quota-bar"><i style={{ width: `${pct}%` }} /></div>
                  <div className="quota-chip-meta">
                    <span>{item.remaining.toLocaleString('fa-IR')} از {item.hourlyLimit.toLocaleString('fa-IR')} باقی‌مانده</span>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="telemetry-muted">
            برای مشاهدهٔ سهمیه زندهٔ دیوار، شیپور و نقشه‌ها، Chrome دارای افزونه را باز کن تا پل زنده متصل شود (تنظیمات با ذخیره روی سرور و افزونه همگام می‌شوند).
          </p>
        )}
      </div>

      <div className="preset-selector">
        <span className="preset-label">پروفایل‌های ایمن و استاندارد:</span>
        <div className="preset-buttons">
          <button
            type="button"
            className={`preset-btn ${currentPreset === 'standard' ? 'active' : ''}`}
            onClick={() => applyPreset('standard')}
            disabled={saving}
          >
            <Scale size={16} />
            <div>
              <strong>استاندارد (پیشنهادی)</strong>
              <small>۳۰ ثانیه مرورگر • ۲۰ در ساعت • خزش ۱۵ ثانیه</small>
            </div>
          </button>
          <button
            type="button"
            className={`preset-btn ${currentPreset === 'conservative' ? 'active' : ''}`}
            onClick={() => applyPreset('conservative')}
            disabled={saving}
          >
            <Shield size={16} />
            <div>
              <strong>محتاطانه</strong>
              <small>۴۵ ثانیه مرورگر • ۱۵ در ساعت • خزش ۳۰ ثانیه</small>
            </div>
          </button>
          <button
            type="button"
            className={`preset-btn ${currentPreset === 'safe' ? 'active' : ''}`}
            onClick={() => applyPreset('safe')}
            disabled={saving}
          >
            <Lock size={16} />
            <div>
              <strong>فوق‌ایمن و ضدبلاک</strong>
              <small>۶۰ ثانیه مرورگر • ۱۰ در ساعت • خزش ۴۵ ثانیه</small>
            </div>
          </button>
        </div>
      </div>

      <div className="rate-limit-grid">
        <div className="rate-limit-field">
          <div className="field-top">
            <span className="field-label"><Layers size={15} /> فاصله بین درخواست‌های مرورگر و افزونه</span>
            <span className="field-value">{(config.browserIntervalMs / 1000).toLocaleString('fa-IR')} ثانیه</span>
          </div>
          <input
            type="range"
            aria-label="فاصله بین درخواست‌های مرورگر و افزونه"
            min="30000"
            max="60000"
            step="1000"
            value={Math.max(30000, Math.min(60000, config.browserIntervalMs))}
            onChange={(e) => setConfig({ ...config, browserIntervalMs: Number(e.target.value) })}
            className="rate-slider"
          />
          <small>قفل ایمنی برای دیوار، شیپور، گوگل‌مپ، نشان، بلد و کتاب اول (۳۰ تا ۶۰ ثانیه)</small>
        </div>

        <div className="rate-limit-field">
          <div className="field-top">
            <span className="field-label"><Activity size={15} /> سقف ساعتی درخواست برای هر سایت</span>
            <span className="field-value">{config.hourlyBrowserLimit.toLocaleString('fa-IR')} درخواست/ساعت</span>
          </div>
          <input
            type="range"
            aria-label="سقف ساعتی درخواست برای هر سایت"
            min="5"
            max="20"
            step="1"
            value={Math.max(5, Math.min(20, config.hourlyBrowserLimit))}
            onChange={(e) => setConfig({ ...config, hourlyBrowserLimit: Number(e.target.value) })}
            className="rate-slider"
          />
          <small>تعداد کل درخواست‌های مجاز در هر ساعت لغزان برای هر منبع در افزونه (۵ تا ۲۰)</small>
        </div>

        <div className="rate-limit-field">
          <div className="field-top">
            <span className="field-label"><Sliders size={15} /> حداکثر آگهی/مکان در هر صف</span>
            <span className="field-value">{config.maxBrowserAds.toLocaleString('fa-IR')} مورد</span>
          </div>
          <input
            type="range"
            aria-label="حداکثر آگهی یا مکان در هر صف"
            min="1"
            max="20"
            step="1"
            value={Math.max(1, Math.min(20, config.maxBrowserAds))}
            onChange={(e) => setConfig({ ...config, maxBrowserAds: Number(e.target.value) })}
            className="rate-slider"
          />
          <small>ظرفیت حداکثری هر صف جست‌وجو در دیوار، شیپور و همراه محلی (۱ تا ۲۰ آگهی)</small>
        </div>

        <div className="rate-limit-field">
          <div className="field-top">
            <span className="field-label"><Clock size={15} /> تاخیر پایه خزش صفحات عمومی وب</span>
            <span className="field-value">{(config.crawlDelayMs / 1000).toLocaleString('fa-IR')} ثانیه</span>
          </div>
          <input
            type="range"
            aria-label="تاخیر پایه خزش صفحات عمومی وب"
            min="15000"
            max="60000"
            step="1000"
            value={Math.max(15000, Math.min(60000, config.crawlDelayMs))}
            onChange={(e) => setConfig({ ...config, crawlDelayMs: Number(e.target.value) })}
            className="rate-slider"
          />
          <small>فاصله زمانی پایه بین دانلود صفحات در خزش ایران‌تجارت و نیازبان با رعایت robots.txt (۱۵ تا ۶۰ ثانیه)</small>
        </div>

        <div className="rate-limit-field">
          <div className="field-top">
            <span className="field-label"><Sparkles size={15} /> نوسان تصادفی انسانی (Jitter)</span>
            <span className="field-value">۰ تا {(config.crawlJitterMs / 1000).toLocaleString('fa-IR')} ثانیه</span>
          </div>
          <input
            type="range"
            aria-label="نوسان تصادفی انسانی"
            min="0"
            max="10000"
            step="500"
            value={config.crawlJitterMs}
            onChange={(e) => setConfig({ ...config, crawlJitterMs: Number(e.target.value) })}
            className="rate-slider"
          />
          <small>افزودن مکث تصادفی بین درخواست‌ها برای شبیه‌سازی رفتار طبیعی و کاهش حساسیت سرورها</small>
        </div>

        <div className="rate-limit-field">
          <div className="field-top">
            <span className="field-label"><Cpu size={15} /> همزمانی پروسه‌ها و سقف صفحات خزش</span>
            <span className="field-value">{config.maxConcurrency.toLocaleString('fa-IR')} موازی · {config.maxPagesPerJob.toLocaleString('fa-IR')} صفحه</span>
          </div>
          <div className="form-row" style={{ marginTop: '4px' }}>
            <div>
              <label style={{ fontSize: '11px', display: 'block', marginBottom: '4px' }}>پروسه‌های موازی (۱ تا ۲)</label>
              <input
                type="number"
                min="1"
                max="2"
                value={Math.max(1, Math.min(2, config.maxConcurrency))}
                onChange={(e) => setConfig({ ...config, maxConcurrency: Number(e.target.value) })}
                style={{ width: '100%', height: '38px' }}
              />
            </div>
            <div>
              <label style={{ fontSize: '11px', display: 'block', marginBottom: '4px' }}>سقف صفحه (۵ تا ۵۰)</label>
              <input
                type="number"
                min="5"
                max="50"
                value={Math.max(5, Math.min(50, config.maxPagesPerJob))}
                onChange={(e) => setConfig({ ...config, maxPagesPerJob: Number(e.target.value) })}
                style={{ width: '100%', height: '38px' }}
              />
            </div>
          </div>
          <small>تعداد پویش‌های هم‌زمان و حداکثر صفحات بررسی‌شده در هر پویش وب</small>
        </div>

        <div className="rate-limit-field">
          <div className="field-top">
            <span className="field-label"><Shield size={15} /> مکث هوشمند در خطاهای محدودیت (Adaptive Backoff)</span>
            <span className="field-value">{config.adaptiveBackoff ? 'فعال' : 'خاموش'}</span>
          </div>
          <label className="backoff-toggle">
            <input
              type="checkbox"
              checked={config.adaptiveBackoff}
              onChange={(e) => setConfig({ ...config, adaptiveBackoff: e.target.checked })}
            />
            <span>در صورت دریافت خطای موقت <code dir="ltr">429</code> یا <code dir="ltr">503</code>، سرعت به‌صورت خودکار نصف شود و بعد دوباره تلاش کند.</span>
          </label>
        </div>

        <div className="rate-limit-field">
          <div className="field-top">
            <span className="field-label"><Lock size={15} /> آستانه تلاش‌های ورود ناموفق به پنل</span>
            <span className="field-value">{config.maxLoginAttempts.toLocaleString('fa-IR')} بار / {config.lockoutMinutes.toLocaleString('fa-IR')} دقیقه</span>
          </div>
          <div className="form-row" style={{ marginTop: '4px' }}>
            <div>
              <label style={{ fontSize: '11px', display: 'block', marginBottom: '4px' }}>حداکثر تلاش</label>
              <input
                type="number"
                min="3"
                max="20"
                value={config.maxLoginAttempts}
                onChange={(e) => setConfig({ ...config, maxLoginAttempts: Number(e.target.value) })}
                style={{ width: '100%', height: '38px' }}
              />
            </div>
            <div>
              <label style={{ fontSize: '11px', display: 'block', marginBottom: '4px' }}>مدت مسدودی (دقیقه)</label>
              <input
                type="number"
                min="1"
                max="30"
                value={config.lockoutMinutes}
                onChange={(e) => setConfig({ ...config, lockoutMinutes: Number(e.target.value) })}
                style={{ width: '100%', height: '38px' }}
              />
            </div>
          </div>
          <small>محافظت از پنل مدیریتی در برابر تلاش‌های ورود غیرمجاز</small>
        </div>
      </div>

      {/* Per-source rate limit overrides */}
      <details className="per-source-overrides" open={perSourceOpen} onToggle={(e) => setPerSourceOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>
          <span><Sliders size={15} /> تنظیم اختصاصی ریت‌لیمیت برای هر منبع (در چارچوب سقف ایمنی)</span>
          <ChevronDown size={16} />
        </summary>
        <div className="per-source-grid">
          {Object.entries(SOURCE_LABELS).map(([sourceId, label]) => {
            const ov = config.perSourceLimits?.[sourceId] ?? {};
            const isPublicHtml = PUBLIC_HTML_SOURCES.has(sourceId);
            const minSec = isPublicHtml ? 15 : 30;
            const maxHr = 20;
            return (
              <div className="per-source-item" key={sourceId}>
                <strong>{label} <small style={{ opacity: 0.7 }}>{isPublicHtml ? '(وب عمومی)' : '(مرورگر قفل‌شده)'}</small></strong>
                <div className="per-source-inputs">
                  <label>
                    <span>فاصله ({minSec}–60 ث)</span>
                    <input
                      type="number"
                      min={minSec}
                      max="60"
                      placeholder="پیش‌فرض"
                      value={ov.intervalMs !== undefined ? Math.round(ov.intervalMs / 1000) : ''}
                      onChange={(e) => updatePerSource(sourceId, 'intervalMs', e.target.value)}
                    />
                  </label>
                  <label>
                    <span>سقف ساعتی (تا {maxHr})</span>
                    <input
                      type="number"
                      min="5"
                      max={maxHr}
                      placeholder="پیش‌فرض"
                      value={ov.hourlyLimit !== undefined ? ov.hourlyLimit : ''}
                      onChange={(e) => updatePerSource(sourceId, 'hourlyLimit', e.target.value)}
                    />
                  </label>
                  <label>
                    <span>سقف صف (تا ۲۰)</span>
                    <input
                      type="number"
                      min="1"
                      max="20"
                      placeholder="پیش‌فرض"
                      value={ov.maxAds !== undefined ? ov.maxAds : ''}
                      onChange={(e) => updatePerSource(sourceId, 'maxAds', e.target.value)}
                    />
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      </details>

      <div className="rate-limit-footer">
        <button
          type="button"
          className="ghost-button"
          onClick={loadSettings}
          disabled={loading || saving}
        >
          <RefreshCw size={14} className={loading ? 'spin' : ''} /> بازنشانی تغییرات
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={() => void saveSettings()}
          disabled={saving || loading}
        >
          {saving ? (
            <>
              <RefreshCw size={15} className="spin" /> در حال ذخیره و همگام‌سازی...
            </>
          ) : (
            <>
              <Check size={15} /> ذخیره و اعمال در کل سیستم
            </>
          )}
        </button>
      </div>
    </section>
  );
}
