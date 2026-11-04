import React, { useEffect, useState } from 'react';
import { Sliders, Zap, Shield, Scale, Check, RefreshCw, AlertTriangle, Clock, Layers, Lock, Cpu } from 'lucide-react';
import type { RateLimitConfig } from '../shared/types';

export default function RateLimitControl({ onSaved }: { onSaved?: () => void }) {
  const [config, setConfig] = useState<RateLimitConfig>({
    crawlDelayMs: 5_000,
    maxConcurrency: 2,
    maxPagesPerJob: 40,
    browserIntervalMs: 10_000,
    maxLoginAttempts: 5,
    lockoutMinutes: 5,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');

  const loadSettings = async () => {
    try {
      setLoading(true);
      setError('');
      const res = await fetch('/api/settings/rate-limit');
      if (res.ok) {
        const data = (await res.json()) as RateLimitConfig;
        setConfig(data);
      }
    } catch {
      setError('امکان دریافت تنظیمات ریت لیمیت فراهم نشد.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSettings();
  }, []);

  const saveSettings = async (override?: RateLimitConfig) => {
    const toSave = override ?? config;
    try {
      setSaving(true);
      setError('');
      setSuccess(false);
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
      setConfig(data.config);
      setSuccess(true);
      onSaved?.();
      setTimeout(() => setSuccess(false), 3500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطای نامشخص در ثبت تنظیمات');
    } finally {
      setSaving(false);
    }
  };

  const applyPreset = (preset: 'fast' | 'balanced' | 'conservative') => {
    let presetConfig: RateLimitConfig;
    if (preset === 'fast') {
      presetConfig = {
        crawlDelayMs: 2_000,
        maxConcurrency: 4,
        maxPagesPerJob: 60,
        browserIntervalMs: 4_000,
        maxLoginAttempts: 10,
        lockoutMinutes: 3,
      };
    } else if (preset === 'conservative') {
      presetConfig = {
        crawlDelayMs: 15_000,
        maxConcurrency: 1,
        maxPagesPerJob: 20,
        browserIntervalMs: 25_000,
        maxLoginAttempts: 3,
        lockoutMinutes: 10,
      };
    } else {
      presetConfig = {
        crawlDelayMs: 5_000,
        maxConcurrency: 2,
        maxPagesPerJob: 40,
        browserIntervalMs: 10_000,
        maxLoginAttempts: 5,
        lockoutMinutes: 5,
      };
    }
    setConfig(presetConfig);
    void saveSettings(presetConfig);
  };

  const currentPreset =
    config.crawlDelayMs === 2_000 && config.maxConcurrency === 4 && config.browserIntervalMs === 4_000
      ? 'fast'
      : config.crawlDelayMs === 15_000 && config.maxConcurrency === 1 && config.browserIntervalMs === 25_000
      ? 'conservative'
      : config.crawlDelayMs === 5_000 && config.maxConcurrency === 2 && config.browserIntervalMs === 10_000
      ? 'balanced'
      : 'custom';

  return (
    <section className="panel rate-limit-card" aria-label="تنظیمات نرخ و محدودیت‌ها">
      <header className="rate-limit-head">
        <div className="rate-limit-title">
          <div className="rate-limit-icon">
            <Sliders size={20} />
          </div>
          <div>
            <h3>تنظیمات نرخ درخواست و ریت لیمیت (Rate Limit)</h3>
            <p>کنترل کامل تاخیر میان درخواست‌ها، همزمانی پروسه‌ها و امنیت ارتباط</p>
          </div>
        </div>
        <div className="rate-limit-badge">
          <span className={`preset-pill ${currentPreset}`}>
            {currentPreset === 'fast' && '⚡ پرسرعت و تهاجمی'}
            {currentPreset === 'balanced' && '⚖️ استاندارد و متعادل'}
            {currentPreset === 'conservative' && '🛡️ محتاطانه و ایمن'}
            {currentPreset === 'custom' && '⚙️ شخصی‌سازی‌شده'}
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
          <span>تنظیمات با موفقیت ذخیره و در دیتابیس لوکال و پروسه‌ها اعمال شد.</span>
        </div>
      )}

      <div className="preset-selector">
        <span className="preset-label">پروفایل‌های آماده:</span>
        <div className="preset-buttons">
          <button
            type="button"
            className={`preset-btn ${currentPreset === 'fast' ? 'active' : ''}`}
            onClick={() => applyPreset('fast')}
            disabled={saving}
          >
            <Zap size={15} />
            <div>
              <strong>پرسرعت</strong>
              <small>۲ ثانیه تاخیر • ۴ تسک</small>
            </div>
          </button>
          <button
            type="button"
            className={`preset-btn ${currentPreset === 'balanced' ? 'active' : ''}`}
            onClick={() => applyPreset('balanced')}
            disabled={saving}
          >
            <Scale size={15} />
            <div>
              <strong>استاندارد (پیشنهادی)</strong>
              <small>۵ ثانیه تاخیر • ۲ تسک</small>
            </div>
          </button>
          <button
            type="button"
            className={`preset-btn ${currentPreset === 'conservative' ? 'active' : ''}`}
            onClick={() => applyPreset('conservative')}
            disabled={saving}
          >
            <Shield size={15} />
            <div>
              <strong>ایمن و مخفی</strong>
              <small>۱۵ ثانیه تاخیر • ۱ تسک</small>
            </div>
          </button>
        </div>
      </div>

      <div className="rate-limit-grid">
        <div className="rate-limit-field">
          <div className="field-top">
            <span className="field-label">
              <Clock size={15} /> تاخیر میان درخواست‌های خزش وب
            </span>
            <span className="field-value">{config.crawlDelayMs / 1000} ثانیه</span>
          </div>
          <input
            type="range"
            min="1000"
            max="30000"
            step="1000"
            value={config.crawlDelayMs}
            onChange={(e) => setConfig({ ...config, crawlDelayMs: Number(e.target.value) })}
            className="rate-slider"
          />
          <small>فاصله زمانی بین دانلود هر صفحه در خزش منابع عمومی (حداقل ۱ تا ۳۰ ثانیه)</small>
        </div>

        <div className="rate-limit-field">
          <div className="field-top">
            <span className="field-label">
              <Cpu size={15} /> حداکثر همزمانی اجرای پروژه‌ها
            </span>
            <span className="field-value">{config.maxConcurrency} پروسه موازی</span>
          </div>
          <input
            type="range"
            min="1"
            max="8"
            step="1"
            value={config.maxConcurrency}
            onChange={(e) => setConfig({ ...config, maxConcurrency: Number(e.target.value) })}
            className="rate-slider"
          />
          <small>تعداد کارهای استخراج که به صورت همزمان می‌توانند فعالیت کنند (۱ تا ۸)</small>
        </div>

        <div className="rate-limit-field">
          <div className="field-top">
            <span className="field-label">
              <Layers size={15} /> تاخیر میان صفحات در مرورگر و اکستنشن
            </span>
            <span className="field-value">{config.browserIntervalMs / 1000} ثانیه</span>
          </div>
          <input
            type="range"
            min="2000"
            max="45000"
            step="1000"
            value={config.browserIntervalMs}
            onChange={(e) => setConfig({ ...config, browserIntervalMs: Number(e.target.value) })}
            className="rate-slider"
          />
          <small>فاصله میان باز کردن صفحات آگهی در مود مرورگر و اتوماسیون (۲ تا ۴۵ ثانیه)</small>
        </div>

        <div className="rate-limit-field">
          <div className="field-top">
            <span className="field-label">
              <Lock size={15} /> آستانه تلاش‌های ورود ناموفق
            </span>
            <span className="field-value">{config.maxLoginAttempts} بار در {config.lockoutMinutes} دقیقه</span>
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
          <small>محافظت از پنل مدیریتی در برابر حملات Brute-force</small>
        </div>
      </div>

      <div className="rate-limit-footer">
        <button
          type="button"
          className="ghost-button"
          onClick={loadSettings}
          disabled={loading || saving}
        >
          <RefreshCw size={14} className={loading ? 'spin' : ''} /> بازنشانی
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={() => void saveSettings()}
          disabled={saving || loading}
        >
          {saving ? (
            <>
              <RefreshCw size={15} className="spin" /> در حال ذخیره...
            </>
          ) : (
            <>
              <Check size={15} /> ذخیره و اعمال تنظیمات
            </>
          )}
        </button>
      </div>
    </section>
  );
}
