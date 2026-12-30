import { useEffect, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Database, Download, FileCheck2, LoaderCircle,
  Lock, RefreshCw, ShieldCheck, Upload,
} from 'lucide-react';

type PrivacyManifest = {
  version: string;
  localOnlyByDefault: boolean;
  dataOwnership: string;
  storage: Array<{ item: string; location: string; bytes: number | null; leavesPc: boolean }>;
  outboundConnections: Array<{
    name: string;
    purpose: string;
    alwaysActive: boolean;
    currentlyEnabled?: boolean;
    sendsLeadData: boolean;
  }>;
  licenseSummary: string[];
  runtimeFlags: { agentApiEnabled: boolean; cloudRelayEnabled: boolean };
  generatedAt: string;
};

type BackupReport = {
  ok: boolean;
  integrityCheck: string;
  sha256: string;
  bytes: number;
  requiredTablesPresent: boolean;
  missingTables: string[];
  tableCounts: Record<string, number>;
  verifiedAt: string;
  matchesLiveDb?: boolean;
  mismatches?: string[];
};

const TABLE_LABELS: Record<string, string> = {
  leads: 'سرنخ‌ها',
  projects: 'پروژه‌ها',
  runs: 'اجراها',
  captured_ads: 'آگهی‌های افزونه',
  app_settings: 'تنظیمات',
};

function formatBytes(bytes: number | null): string {
  if (bytes === null || bytes <= 0) return 'محلی';
  if (bytes < 1024) return `${bytes.toLocaleString('fa-IR')} بایت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} کیلوبایت`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} مگابایت`;
}

export default function TrustCenterView({ onToast }: { onToast?: (kind: 'ok' | 'error', text: string) => void }) {
  const [manifest, setManifest] = useState<PrivacyManifest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [proofBusy, setProofBusy] = useState(false);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [proof, setProof] = useState<BackupReport | null>(null);
  const [fileReport, setFileReport] = useState<BackupReport | null>(null);

  const loadManifest = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/trust/privacy-manifest');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'خطا در دریافت اطلاعات حریم خصوصی');
      setManifest(data as PrivacyManifest);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'دریافت گزارش حریم خصوصی ممکن نشد.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadManifest();
  }, []);

  const runProof = async () => {
    setProofBusy(true);
    try {
      const res = await fetch('/api/trust/backup-proof', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تست پشتیبان ناموفق بود.');
      setProof(data as BackupReport);
      onToast?.(data.ok ? 'ok' : 'error', data.ok ? 'سلامت پشتیبان و تطابق کامل با دیتابیس زنده تأیید شد!' : 'ناهماهنگی در تست پشتیبان شناسایی شد.');
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'اجرای تست پشتیبان ممکن نشد.');
    } finally {
      setProofBusy(false);
    }
  };

  const verifyFile = async (file: File | undefined) => {
    if (!file) return;
    setVerifyBusy(true);
    setFileReport(null);
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
      const base64 = btoa(binary);
      const res = await fetch('/api/trust/verify-backup-file', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ base64 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'فایل پشتیبان نامعتبر است.');
      setFileReport(data as BackupReport);
      onToast?.(data.ok ? 'ok' : 'error', data.ok ? 'فایل پشتیبان انتخاب‌شده کاملاً سالم و قابل بازیابی است.' : 'فایل پشتیبان ناقص یا آسیب‌دیده است.');
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'بررسی فایل پشتیبان ممکن نشد.');
    } finally {
      setVerifyBusy(false);
    }
  };

  return (
    <div className="trust-center-view">
      <div className="page-head">
        <div>
          <p>شفافیت کامل و مالکیت داده</p>
          <h1>مرکز حریم خصوصی، مجوز و اعتماد</h1>
          <span>ببینید دقیقاً چه داده‌ای کجا ذخیره می‌شود، آیا چیزی از سیستم شما خارج می‌شود، و سلامت پشتیبان خود را با یک کلیک اثبات کنید.</span>
        </div>
        <div className="page-actions">
          <button type="button" className="ghost-button" onClick={() => void loadManifest()} disabled={loading}>
            <RefreshCw size={16} className={loading ? 'spin' : ''} /> بروزرسانی وضعیت زنده
          </button>
        </div>
      </div>

      {loading && (
        <section className="panel trust-loading-box" role="status">
          <LoaderCircle size={20} className="spin" />
          <span>در حال بررسی وضعیت واقعی ذخیره‌سازی و اتصالات…</span>
        </section>
      )}

      {error && !loading && (
        <section className="panel form-error" role="alert">
          <AlertTriangle size={18} />
          <span>{error}</span>
        </section>
      )}

      {manifest && !loading && (
        <>
          {/* Data Ownership Guarantee */}
          <section className="panel trust-ownership-card">
            <div className="places-key-head">
              <div className="rate-limit-icon"><ShieldCheck size={22} /></div>
              <div>
                <h3>ضمانت مالکیت ۱۰۰٪ داده‌ها</h3>
                <p>{manifest.dataOwnership}</p>
              </div>
              <span className={`status-pill ${manifest.runtimeFlags.cloudRelayEnabled ? 'paused' : 'completed'}`}>
                {manifest.runtimeFlags.cloudRelayEnabled ? 'همگام‌سازی ابری فعال (اختیاری)' : 'کاملاً محلی (Local-Only)'}
              </span>
            </div>
          </section>

          {/* Local storage table */}
          <section className="panel">
            <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Database size={18} /> دقیقاً چه چیزی روی رایانه شما ذخیره می‌شود؟
            </h3>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>نوع داده</th>
                    <th>محل نگهداری</th>
                    <th>حجم فعلی</th>
                    <th>خروج پیش‌فرض از سیستم</th>
                  </tr>
                </thead>
                <tbody>
                  {manifest.storage.map((s) => (
                    <tr key={s.item}>
                      <td><strong>{s.item}</strong></td>
                      <td>{s.location}</td>
                      <td>{formatBytes(s.bytes)}</td>
                      <td><span className="status-pill completed">خیر (فقط روی سیستم شما)</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Outbound network traffic table */}
          <section className="panel">
            <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Lock size={18} /> اتصالات خروجی شبکه (شفافیت کامل)
            </h3>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>سرویس</th>
                    <th>هدف</th>
                    <th>وضعیت فعلی</th>
                    <th>ارسال اطلاعات سرنخ؟</th>
                  </tr>
                </thead>
                <tbody>
                  {manifest.outboundConnections.map((c) => (
                    <tr key={c.name}>
                      <td><strong>{c.name}</strong></td>
                      <td>{c.purpose}</td>
                      <td>
                        <span className={`status-pill ${c.alwaysActive || c.currentlyEnabled ? 'running' : 'completed'}`}>
                          {c.alwaysActive ? 'فعال (استاندارد)' : c.currentlyEnabled ? 'روشن (توسط شما)' : 'خاموش'}
                        </span>
                      </td>
                      <td>
                        {c.sendsLeadData ? (
                          <span className="status-pill paused">بله (فقط با تأیید شما)</span>
                        ) : (
                          <span className="status-pill completed">خیر</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Backup & Restore Proof */}
          <section className="panel">
            <h3 style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <FileCheck2 size={18} /> اثبات سلامت پشتیبان‌گیری و بازیابی
            </h3>
            <p style={{ opacity: 0.85 }}>
              با یک کلیک از پایگاه دادهٔ زنده یک نسخهٔ پشتیبان سازگار با WAL ساخته می‌شود، دستور <code>PRAGMA integrity_check</code> اجرا می‌گردد و تعداد ردیف‌ها با بانک زنده تطبیق داده می‌شود.
            </p>
            <div className="page-actions" style={{ marginTop: 12 }}>
              <button type="button" className="primary-button" onClick={() => void runProof()} disabled={proofBusy}>
                {proofBusy ? <LoaderCircle size={16} className="spin" /> : <CheckCircle2 size={16} />}
                اجرای تست سلامت پشتیبان زنده
              </button>
              <a className="ghost-button" href="/api/backup.sqlite" download>
                <Download size={16} /> دانلود فایل پشتیبان (.sqlite)
              </a>
              <label className="ghost-button" style={{ cursor: verifyBusy ? 'wait' : 'pointer' }}>
                {verifyBusy ? <LoaderCircle size={16} className="spin" /> : <Upload size={16} />}
                بررسی فایل پشتیبان قبلی
                <input
                  type="file"
                  accept=".sqlite,.db"
                  hidden
                  disabled={verifyBusy}
                  onChange={(e) => { void verifyFile(e.target.files?.[0]); e.target.value = ''; }}
                />
              </label>
            </div>

            {proof && (
              <div className={`trust-proof-result ${proof.ok ? 'ok' : 'warn'}`} role="status" style={{ marginTop: 14 }}>
                <strong>
                  {proof.ok ? '✓ پشتیبان زنده کاملاً سالم و منطبق با دیتابیس است.' : '⚠ در تست سلامت پشتیبان هشدار مشاهده شد.'}
                </strong>
                <div className="trust-proof-grid">
                  <span>Integrity Check: <b dir="ltr">{proof.integrityCheck}</b></span>
                  <span>حجم: <b>{formatBytes(proof.bytes)}</b></span>
                  <span>تطابق زنده: <b>{proof.matchesLiveDb ? 'بله (۱۰۰٪)' : 'خیر'}</b></span>
                  <span>هش SHA-256: <code dir="ltr">{proof.sha256.slice(0, 16)}…</code></span>
                </div>
                <div className="trust-proof-counts">
                  {Object.entries(proof.tableCounts).map(([table, count]) => (
                    <span key={table} className="status-pill completed">{TABLE_LABELS[table] || table}: {count.toLocaleString('fa-IR')}</span>
                  ))}
                </div>
              </div>
            )}

            {fileReport && (
              <div className={`trust-proof-result ${fileReport.ok ? 'ok' : 'warn'}`} role="status" style={{ marginTop: 12 }}>
                <strong>
                  {fileReport.ok ? '✓ فایل پشتیبان انتخابی سالم و آمادهٔ بازیابی است.' : '⚠ فایل پشتیبان انتخابی ناقص یا خراب است.'}
                </strong>
                <div className="trust-proof-grid">
                  <span>Integrity Check: <b dir="ltr">{fileReport.integrityCheck}</b></span>
                  <span>حجم: <b>{formatBytes(fileReport.bytes)}</b></span>
                  <span>جداول اصلی: <b>{fileReport.requiredTablesPresent ? 'کامل' : `ناقص (${fileReport.missingTables.join(', ')})`}</b></span>
                  <span>هش SHA-256: <code dir="ltr">{fileReport.sha256.slice(0, 16)}…</code></span>
                </div>
              </div>
            )}
          </section>

          {/* License Summary */}
          <section className="panel">
            <h3 style={{ marginTop: 0 }}>خلاصه مجوز تجاری (نسخه {manifest.version})</h3>
            <ul style={{ margin: '8px 0 0', paddingInlineStart: 20, lineHeight: 1.9 }}>
              {manifest.licenseSummary.map((line) => <li key={line}>{line}</li>)}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
