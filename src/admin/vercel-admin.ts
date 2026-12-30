import { createHash, randomBytes } from 'node:crypto';
import express from 'express';
import { formatHwidCode, issueLicenseToken, type LicensePlan } from '../shared/license.js';
import { mountVercelCloudRelay } from './cloud-relay-routes.js';
import { mountHwidResetRoutes } from './hwid-reset-routes.js';
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_TTL_MS,
  appendAdminAuditLog,
  checkLoginLockout,
  clearLoginFailures,
  createSignedAdminSession,
  isAdminAuthConfigured,
  parseSignedAdminSession,
  readAdminAuditLog,
  recordLoginFailure,
  shouldRotateSession,
  verifyAdminPassword,
  verifyTotpCode,
  type ParsedAdminSession,
} from './admin-security.js';

export type CustomerLicenseRecord = {
  lid: string;
  lidHash: string;
  customer: string;
  phone: string;
  note: string;
  plan: LicensePlan;
  hwidCode: string;
  hwidHash: string;
  issuedAt: string;
  expiresAt: string | null;
  status: 'active' | 'revoked';
  token: string;
};

const BLOB_PATH = 'lead-radar-admin/licenses.json';
const SALES_BLOB_PATH = 'lead-radar-admin/sales-config.json';
const SESSION_COOKIE = ADMIN_SESSION_COOKIE;
const SESSION_TTL_MS = ADMIN_SESSION_TTL_MS;

export type AdminSalesConfig = {
  brandName: string;
  telegramUrl: string;
  whatsappUrl: string;
  phone: string;
  supportNote: string;
};

function readCookie(req: express.Request, name: string): string | undefined {
  return req.headers.cookie
    ?.split(';')
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

function getAdminSession(req: express.Request): ParsedAdminSession | null {
  const secret = process.env.APP_SESSION_SECRET || '';
  if (!isAdminAuthConfigured()) return null;
  return parseSignedAdminSession(readCookie(req, SESSION_COOKIE), secret);
}

function isAdminAuthenticated(req: express.Request): boolean {
  return Boolean(getAdminSession(req));
}

function issueSessionCookie(res: express.Response, secret: string): ParsedAdminSession {
  const { token, session } = createSignedAdminSession(secret);
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.ADMIN_COOKIE_INSECURE !== '1',
    sameSite: 'strict',
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
  return session;
}

async function readLicensesBlob(): Promise<CustomerLicenseRecord[]> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error('BLOB_READ_WRITE_TOKEN تنظیم نشده است.');
  const listRes = await fetch(`https://blob.vercel-storage.com?prefix=${encodeURIComponent(BLOB_PATH)}`, {
    headers: { authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  if (!listRes.ok) throw new Error(`خطا در خواندن لیست Blob: ${listRes.status}`);
  const data = (await listRes.json()) as { blobs?: Array<{ pathname: string; url: string }> };
  const found = data.blobs?.find((b) => b.pathname === BLOB_PATH);
  if (!found) return [];
  const fileRes = await fetch(found.url, { cache: 'no-store' });
  if (!fileRes.ok) return [];
  const parsed = await fileRes.json().catch(() => []);
  return Array.isArray(parsed) ? (parsed as CustomerLicenseRecord[]) : [];
}

async function writeLicensesBlob(records: CustomerLicenseRecord[]): Promise<void> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error('BLOB_READ_WRITE_TOKEN تنظیم نشده است.');
  const res = await fetch(`https://blob.vercel-storage.com/${BLOB_PATH}`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json; charset=utf-8',
      'x-api-version': '7',
      'x-add-random-suffix': '0',
      'x-allow-overwrite': '1',
    },
    body: JSON.stringify(records, null, 2),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`ذخیره در Vercel Blob ناموفق بود (${res.status}): ${errText}`);
  }
}

async function readSalesConfigBlob(): Promise<AdminSalesConfig> {
  const fallback: AdminSalesConfig = {
    brandName: 'رادار سرنخ (Lead Radar Studio)',
    telegramUrl: '',
    whatsappUrl: '',
    phone: '',
    supportNote: 'برای استعلام قیمت و دریافت کلید لایسنس با تیم فروش در ارتباط باشید.',
  };
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) return fallback;
  const listRes = await fetch(`https://blob.vercel-storage.com?prefix=${encodeURIComponent(SALES_BLOB_PATH)}`, {
    headers: { authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  if (!listRes.ok) return fallback;
  const data = (await listRes.json()) as { blobs?: Array<{ pathname: string; url: string }> };
  const found = data.blobs?.find((b) => b.pathname === SALES_BLOB_PATH);
  if (!found) return fallback;
  const fileRes = await fetch(found.url, { cache: 'no-store' });
  if (!fileRes.ok) return fallback;
  const parsed = (await fileRes.json().catch(() => ({}))) as Partial<AdminSalesConfig>;
  return { ...fallback, ...parsed };
}

async function writeSalesConfigBlob(cfg: AdminSalesConfig): Promise<void> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error('BLOB_READ_WRITE_TOKEN تنظیم نشده است.');
  const res = await fetch(`https://blob.vercel-storage.com/${SALES_BLOB_PATH}`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json; charset=utf-8',
      'x-api-version': '7',
      'x-add-random-suffix': '0',
      'x-allow-overwrite': '1',
    },
    body: JSON.stringify(cfg, null, 2),
  });
  if (!res.ok) throw new Error(`ذخیره تنظیمات فروش در Blob ناموفق بود (${res.status})`);
}

function normalizeHwid(input: string): string {
  const clean = input.trim().replace(/^LRHW-/i, '');
  if (!/^[a-f0-9]{64}$/i.test(clean)) {
    throw new Error('کد HWID باید ۶۴ کاراکتر هگز (با پیشوند LRHW- یا بدون آن) باشد.');
  }
  return clean.toLowerCase();
}

function renderAdminHtml(): string {
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>پنل ادمین و لایسنس | رادار لید پرو</title>
  <style>
    @font-face {
      font-family: 'Vazirmatn';
      src: url('/fonts/Vazirmatn.ttf') format('truetype');
      font-weight: 100 900;
      font-display: swap;
    }
    :root {
      --bg: #070b14;
      --panel: #101726;
      --panel-2: #151e32;
      --border: rgba(148, 163, 184, 0.14);
      --text: #f1f5f9;
      --muted: #94a3b8;
      --accent: #818cf8;
      --accent-bg: rgba(129, 140, 248, 0.14);
      --green: #34d399;
      --red: #fb7185;
      --orange: #fbbf24;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: radial-gradient(ellipse 80% 45% at 50% -10%, rgba(99,102,241,0.16), transparent 70%), var(--bg);
      color: var(--text);
      font-family: 'Vazirmatn', system-ui, Tahoma, sans-serif;
      min-height: 100vh;
    }
    .wrap { max-width: 1220px; margin: 0 auto; padding: 24px 18px 60px; }
    header.top {
      display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap;
      margin-bottom: 22px; padding-bottom: 16px; border-bottom: 1px solid var(--border);
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .logo {
      width: 44px; height: 44px; border-radius: 13px;
      background: linear-gradient(135deg, #818cf8, #4f46e5);
      display: grid; place-items: center; font-weight: 800; font-size: 18px; color: #fff;
      box-shadow: 0 8px 24px -6px rgba(99,102,241,0.55);
    }
    h1 { margin: 0; font-size: 20px; }
    .sub { color: var(--muted); font-size: 12.5px; margin-top: 2px; }
    .card {
      background: var(--panel); border: 1px solid var(--border); border-radius: 16px;
      padding: 18px; margin-bottom: 18px;
    }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; margin-bottom: 18px; }
    .kpi { background: var(--panel); border: 1px solid var(--border); border-radius: 14px; padding: 14px 16px; }
    .kpi span { display: block; font-size: 12px; color: var(--muted); }
    .kpi strong { display: block; font-size: 26px; margin-top: 6px; }
    .grid2 { display: grid; grid-template-columns: 1.1fr 0.9fr; gap: 16px; }
    @media (max-width: 900px) { .grid2 { grid-template-columns: 1fr; } }
    .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .form-grid .wide { grid-column: 1 / -1; }
    label { display: grid; gap: 5px; font-size: 12px; color: var(--muted); }
    input, select, textarea {
      width: 100%; background: var(--panel-2); border: 1px solid var(--border);
      border-radius: 10px; padding: 9px 11px; color: var(--text); font-family: inherit; font-size: 13px;
    }
    button, .btn {
      border: 0; border-radius: 10px; padding: 9px 15px; font-family: inherit; font-size: 13px; font-weight: 600;
      cursor: pointer; display: inline-flex; align-items: center; gap: 6px; text-decoration: none;
    }
    .btn-primary { background: linear-gradient(135deg, #6366f1, #4f46e5); color: #fff; }
    .btn-ghost { background: var(--panel-2); color: var(--text); border: 1px solid var(--border); }
    .btn-danger { background: rgba(251,113,133,0.14); color: var(--red); border: 1px solid rgba(251,113,133,0.3); }
    .btn-ok { background: rgba(52,211,153,0.14); color: var(--green); border: 1px solid rgba(52,211,153,0.3); }
    .issued-box {
      margin-top: 12px; background: rgba(52,211,153,0.08); border: 1px solid rgba(52,211,153,0.35);
      border-radius: 12px; padding: 12px; display: none; gap: 8px;
    }
    .issued-box code {
      display: block; word-break: break-all; font-size: 11px; color: var(--green);
      background: rgba(0,0,0,0.35); padding: 9px; border-radius: 8px; direction: ltr;
    }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th, td { padding: 10px 8px; text-align: right; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 500; font-size: 11.5px; }
    .pill { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 11px; font-weight: 600; }
    .pill.active { background: rgba(52,211,153,0.16); color: var(--green); }
    .pill.revoked { background: rgba(251,113,133,0.16); color: var(--red); }
    .login-wrap { min-height: 100vh; display: grid; place-items: center; padding: 18px; }
    .login-box { width: 100%; max-width: 400px; background: var(--panel); border: 1px solid var(--border); border-radius: 18px; padding: 26px; display: grid; gap: 14px; }
    .err { color: var(--red); font-size: 12.5px; }
    .dl-row { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 10px; }
    .table-wrap { overflow-x: auto; }
  </style>
</head>
<body>
  <div id="app"></div>
  <script>
    const el = document.getElementById('app');
    let state = { auth: false, items: [], search: '', loading: true, error: '' };

    async function api(path, opts) {
      const r = await fetch(path, { ...opts, headers: { 'content-type': 'application/json', ...(opts?.headers || {}) } });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || 'خطا در ارتباط');
      return data;
    }

    async function boot() {
      try {
        const me = await api('/api/admin/me');
        state.auth = me.authenticated;
        if (state.auth) await loadCustomers();
      } catch (e) {
        state.error = e.message;
      } finally {
        state.loading = false;
        render();
      }
    }

    async function loadCustomers() {
      const data = await api('/api/admin/customers');
      state.items = data.items || [];
      state.sales = data.sales || {};
    }

    function esc(v) {
      return String(v == null ? '' : v)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function render() {
      if (state.loading) {
        el.innerHTML = '<div class="login-wrap"><p>در حال بارگذاری پنل مدیریت…</p></div>';
        return;
      }
      if (!state.auth) {
        el.innerHTML = \`
          <div class="login-wrap">
            <form class="login-box" id="login_form">
              <div class="brand"><div class="logo">LR</div><div><h1>پنل مدیریت رادار لید</h1><div class="sub">مدیریت مشتریان و صدور لایسنس</div></div></div>
              <label>رمز مدیریت<input id="pw" type="password" required autofocus placeholder="رمز ورود ادمین..." /></label>
              <label>کد دو مرحله‌ای (اختیاری / در صورت فعال بودن 2FA)<input id="totp" type="text" inputmode="numeric" maxlength="6" placeholder="مثلاً 123456" autocomplete="one-time-code" style="direction:ltr;text-align:center" /></label>
              \${state.error ? '<div class="err">' + esc(state.error) + '</div>' : ''}
              <button class="btn-primary" type="submit">ورود به پنل ادمین</button>
            </form>
          </div>\`;
        document.getElementById('login_form')?.addEventListener('submit', doLogin);
        return;
      }

      const activeCount = state.items.filter(x => x.status === 'active').length;
      const revokedCount = state.items.filter(x => x.status === 'revoked').length;
      const q = state.search.trim().toLowerCase();
      const filtered = state.items.filter(x => !q || (String(x.customer||'') + ' ' + String(x.phone||'') + ' ' + String(x.lid||'') + ' ' + String(x.hwidCode||'')).toLowerCase().includes(q));

      el.innerHTML = \`
        <div class="wrap">
          <header class="top">
            <div class="brand">
              <div class="logo">LR</div>
              <div><h1>پنل مدیریت مشتریان و لایسنس رادار لید</h1><div class="sub">صدور فوری کلید سخت‌افزاری (HWID)، ابطال از راه دور و لینک‌های دانلود</div></div>
            </div>
            <div style="display:flex;gap:8px">
              <button class="btn-ghost" id="btn_refresh">به‌روزرسانی</button>
              <button class="btn-ghost" id="btn_logout">خروج</button>
            </div>
          </header>

          <div class="kpis">
            <div class="kpi"><span>کل مشتریان ثبت‌شده</span><strong>\${state.items.length.toLocaleString('fa-IR')}</strong></div>
            <div class="kpi"><span>لایسنس‌های فعال</span><strong style="color:var(--green)">\${activeCount.toLocaleString('fa-IR')}</strong></div>
            <div class="kpi"><span>ابطال‌شده</span><strong style="color:var(--red)">\${revokedCount.toLocaleString('fa-IR')}</strong></div>
          </div>

          <div class="grid2">
            <section class="card">
              <h2 style="margin:0 0 12px;font-size:16px">صدور لایسنس جدید</h2>
              <form class="form-grid" id="issue_form">
                <label>نام مشتری / شرکت<input id="f_customer" required placeholder="مثلاً شرکت آلفا" /></label>
                <label>شماره تماس / تلگرام<input id="f_phone" dir="ltr" placeholder="0912..." /></label>
                <label class="wide">کد سخت‌افزاری مشتری (HWID)<input id="f_hwid" dir="ltr" required placeholder="LRHW-..." /></label>
                <label>پلن<select id="f_plan"><option value="basic">پایه (Basic)</option><option value="pro" selected>حرفه‌ای (Pro)</option><option value="team">تیمی (Team)</option><option value="trial">آزمایشی (Trial)</option></select></label>
                <label>مدت اعتبار<select id="f_days"><option value="365">۱ ساله (۳۶۵ روز)</option><option value="90">۳ ماهه (۹۰ روز)</option><option value="30">۱ ماهه (۳۰ روز)</option><option value="14">تست ۱۴ روزه (Trial)</option><option value="7">تست ۷ روزه (Trial پیش‌فرض)</option><option value="lifetime">دائمی (Lifetime)</option></select></label>
                <div class="wide" style="display:flex;gap:8px;flex-wrap:wrap">
                  <button type="button" class="btn-ghost" id="btn_quick_trial_7">انتخاب سریع: تست ۷ روزه</button>
                  <button type="button" class="btn-ghost" id="btn_quick_trial_14">انتخاب سریع: تست ۱۴ روزه</button>
                </div>
                <label class="wide">یادداشت (اختیاری)<input id="f_note" placeholder="توضیحات یا کانال فروش..." /></label>
                <div class="wide"><button class="btn-primary" type="submit">ساخت و ثبت لایسنس</button></div>
              </form>
              <div id="issued_box" class="issued-box">
                <div style="display:flex;justify-content:space-between;align-items:center">
                  <strong style="color:var(--green);font-size:13px">لایسنس با موفقیت صادر و ذخیره شد!</strong>
                  <button type="button" class="btn-ok" id="btn_copy_issued">کپی کلید لایسنس</button>
                </div>
                <code id="issued_token"></code>
              </div>
            </section>

            <section class="card">
              <h2 style="margin:0 0 10px;font-size:16px">کانال فروش و استعلام قیمت</h2>
              <p class="sub">این لینک‌ها در پنجره ارتقا و صفحه فعال‌سازی مشتریان نمایش داده می‌شوند.</p>
              <form class="form-grid" id="sales_form" style="margin-top:8px">
                <label class="wide">لینک تلگرام فروش (https://t.me/...)<input id="s_telegram" dir="ltr" placeholder="https://t.me/your_sales" value="\${esc(state.sales?.telegramUrl || '')}" /></label>
                <label class="wide">لینک واتساپ فروش (https://wa.me/...)<input id="s_whatsapp" dir="ltr" placeholder="https://wa.me/98912..." value="\${esc(state.sales?.whatsappUrl || '')}" /></label>
                <label>تلفن تماس<input id="s_phone" dir="ltr" placeholder="0912..." value="\${esc(state.sales?.phone || '')}" /></label>
                <div style="display:flex;align-items:end"><button class="btn-ok" type="submit">ذخیره کانال فروش</button></div>
              </form>
              <hr style="border:0;border-top:1px solid var(--border);margin:14px 0" />
              <h2 style="margin:0 0 10px;font-size:15px">لینک‌های مستقیم دانلود برنامه (GitHub Releases)</h2>
              <p class="sub">نصاب سبک (Stub) بدون سورس اصلی است و پس از وارد کردن لایسنس، نسخه رمزنگاری‌شده را دانلود می‌کند.</p>
              <div class="dl-row">
                <a class="btn btn-primary" href="https://github.com/adib-rahamani-dev/lead-radar-releases/releases/latest" target="_blank" rel="noopener noreferrer">صفحه آخرین نسخه (Releases)</a>
              </div>
              <p class="sub" style="margin-top:10px">لیست ابطال: <code>/api/public/revocations</code></p>
              <hr style="border:0;border-top:1px solid var(--border);margin:14px 0" />
              <h3 style="margin:0 0 8px;font-size:14.5px">اتصال هوش مصنوعی ابری (اختیاری)</h3>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
                <button type="button" class="btn-primary" id="btn_rotate_cloud">تولید / تغییر کلید API ابری</button>
                <a class="btn btn-ghost" href="/api/openapi.json" target="_blank" rel="noopener noreferrer">OpenAPI JSON</a>
              </div>
              <div id="cloud_key_box" class="issued-box" style="margin-top:10px">
                <div style="display:flex;justify-content:space-between;align-items:center">
                  <strong style="color:var(--green);font-size:12px">کلید API ابری:</strong>
                  <button type="button" class="btn-ok" id="btn_copy_cloud">کپی کلید</button>
                </div>
                <code id="cloud_key_val"></code>
              </div>
            </section>
          </div>

          <section class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px">
              <h2 style="margin:0;font-size:16px">فهرست مشتریان و لایسنس‌ها</h2>
              <input id="search_input" style="max-width:280px" placeholder="جستجو نام، شماره، شناسه یا HWID…" value="\${esc(state.search)}" />
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>شناسه</th><th>مشتری</th><th>تماس</th><th>HWID</th><th>پلن</th><th>انقضا</th><th>وضعیت</th><th>عملیات</th></tr></thead>
                <tbody id="customers_tbody">
                  \${filtered.length ? filtered.map(c => \`
                    <tr>
                      <td dir="ltr">\${esc(c.lid)}</td>
                      <td><b>\${esc(c.customer)}</b>\${c.note ? '<div class="sub">' + esc(c.note) + '</div>' : ''}</td>
                      <td dir="ltr">\${esc(c.phone || '—')}</td>
                      <td dir="ltr">\${esc(c.hwidCode)}</td>
                      <td>\${esc(c.plan)}</td>
                      <td>\${c.expiresAt ? esc(new Date(c.expiresAt).toLocaleDateString('fa-IR')) : 'دائمی'}</td>
                      <td><span class="pill \${c.status === 'active' ? 'active' : 'revoked'}">\${c.status === 'active' ? 'فعال' : 'ابطال‌شده'}</span></td>
                      <td style="display:flex;gap:6px">
                        <button class="btn-ghost" data-copy-lid="\${esc(c.lid)}">کپی کلید</button>
                        <button class="\${c.status === 'active' ? 'btn-danger' : 'btn-ok'}" data-toggle-lid="\${esc(c.lid)}" data-revoke="\${c.status === 'active' ? '1' : '0'}">\${c.status === 'active' ? 'ابطال' : 'فعال‌سازی'}</button>
                      </td>
                    </tr>\`).join('') : '<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:24px">هنوز لایسنسی ثبت نشده است.</td></tr>'}
                </tbody>
              </table>
            </div>
          </section>
        </div>\`;
      document.getElementById('btn_refresh')?.addEventListener('click', refreshList);
      document.getElementById('btn_logout')?.addEventListener('click', doLogout);
      document.getElementById('issue_form')?.addEventListener('submit', issueLicense);
      document.getElementById('sales_form')?.addEventListener('submit', saveSalesConfig);
      document.getElementById('btn_quick_trial_7')?.addEventListener('click', () => {
        const p = document.getElementById('f_plan'); const d = document.getElementById('f_days');
        if (p) p.value = 'trial'; if (d) d.value = '7';
      });
      document.getElementById('btn_quick_trial_14')?.addEventListener('click', () => {
        const p = document.getElementById('f_plan'); const d = document.getElementById('f_days');
        if (p) p.value = 'trial'; if (d) d.value = '14';
      });
      document.getElementById('btn_copy_issued')?.addEventListener('click', copyIssued);
      document.getElementById('btn_rotate_cloud')?.addEventListener('click', rotateCloudKey);
      document.getElementById('btn_copy_cloud')?.addEventListener('click', () => copyText(document.getElementById('cloud_key_val')?.textContent || ''));
      const searchEl = document.getElementById('search_input');
      if (searchEl) {
        searchEl.addEventListener('input', (ev) => {
          state.search = ev.target.value;
          const pos = ev.target.selectionStart;
          render();
          const nextEl = document.getElementById('search_input');
          if (nextEl) { nextEl.focus(); try { nextEl.setSelectionRange(pos, pos); } catch {} }
        });
      }
      document.querySelectorAll('[data-copy-lid]').forEach(btn => {
        btn.addEventListener('click', () => {
          const rec = state.items.find(x => x.lid === btn.getAttribute('data-copy-lid'));
          if (rec && rec.token) copyText(rec.token);
        });
      });
      document.querySelectorAll('[data-toggle-lid]').forEach(btn => {
        btn.addEventListener('click', () => {
          const lid = btn.getAttribute('data-toggle-lid');
          const revoke = btn.getAttribute('data-revoke') === '1';
          if (lid) toggleRevoke(lid, revoke);
        });
      });
    }

    async function saveSalesConfig(e) {
      e.preventDefault();
      try {
        const res = await api('/api/admin/sales-config', {
          method: 'POST',
          body: JSON.stringify({
            telegramUrl: document.getElementById('s_telegram').value,
            whatsappUrl: document.getElementById('s_whatsapp').value,
            phone: document.getElementById('s_phone').value,
          }),
        });
        state.sales = res.config;
        alert('تنظیمات کانال فروش ذخیره شد.');
      } catch (err) { alert(err.message); }
    }

    async function doLogin(e) {
      e.preventDefault();
      state.error = '';
      try {
        await api('/api/admin/login', {
          method: 'POST',
          body: JSON.stringify({
            password: document.getElementById('pw').value,
            totpCode: document.getElementById('totp')?.value || '',
          }),
        });
        state.auth = true;
        await loadCustomers();
      } catch (err) { state.error = err.message; }
      render();
    }

    async function doLogout() {
      await api('/api/admin/logout', { method: 'POST', body: '{}' });
      state.auth = false; state.items = [];
      render();
    }

    async function refreshList() {
      await loadCustomers();
      render();
    }

    async function issueLicense(e) {
      e.preventDefault();
      try {
        const res = await api('/api/admin/licenses/issue', {
          method: 'POST',
          body: JSON.stringify({
            customer: document.getElementById('f_customer').value,
            phone: document.getElementById('f_phone').value,
            hwid: document.getElementById('f_hwid').value,
            plan: document.getElementById('f_plan').value,
            days: document.getElementById('f_days').value,
            note: document.getElementById('f_note').value,
          }),
        });
        await loadCustomers();
        render();
        const box = document.getElementById('issued_box');
        const tok = document.getElementById('issued_token');
        if (box && tok) {
          box.style.display = 'grid';
          tok.textContent = res.token;
        }
      } catch (err) { alert(err.message); }
    }

    async function toggleRevoke(lid, revoke) {
      await api('/api/admin/licenses/' + encodeURIComponent(lid) + (revoke ? '/revoke' : '/restore'), { method: 'POST', body: '{}' });
      await loadCustomers();
      render();
    }

    function copyText(text) {
      navigator.clipboard.writeText(text).then(() => alert('کلید لایسنس کپی شد!'));
    }

    function copyIssued() {
      const text = document.getElementById('issued_token')?.textContent || '';
      if (text) copyText(text);
    }

    async function rotateCloudKey() {
      try {
        const res = await api('/api/admin/cloud-api/rotate-key', { method: 'POST', body: '{}' });
        const box = document.getElementById('cloud_key_box');
        const val = document.getElementById('cloud_key_val');
        if (box && val) {
          box.style.display = 'grid';
          val.textContent = res.apiKey;
        }
      } catch (err) { alert(err.message); }
    }

    boot();
  </script>
</body>
</html>`;
}

export function createVercelAdminApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(express.json({ limit: '2mb' }));

  app.get(['/', '/admin'], (_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(renderAdminHtml());
  });

  app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'lead-radar-admin' }));

  app.get('/api/public/revocations', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const all = await readLicensesBlob();
      const revokedHashes = all.filter((x) => x.status === 'revoked').map((x) => x.lidHash);
      res.json({ revokedHashes, updatedAt: new Date().toISOString() });
    } catch {
      res.status(503).json({ error: 'فهرست ابطال موقتاً در دسترس نیست.' });
    }
  });

  app.get('/api/admin/me', (req, res) => {
    const configured = isAdminAuthConfigured();
    const session = getAdminSession(req);
    const usingLegacyHash = !process.env.APP_PASSWORD_SCRYPT && Boolean(process.env.APP_PASSWORD_SHA256);
    res.json({
      authenticated: Boolean(session),
      configured,
      totpRequired: Boolean(process.env.APP_ADMIN_TOTP_SECRET),
      usingLegacyHash,
    });
  });

  app.post('/api/admin/login', async (req, res) => {
    const ip = String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0]!.trim();
    const lockout = await checkLoginLockout(ip);
    if (lockout.locked) {
      res.setHeader('Retry-After', String(lockout.retryAfterSeconds));
      return res.status(429).json({
        error: `تلاش‌های ناموفق بیش از حد مجاز است؛ ${Math.ceil(lockout.retryAfterSeconds / 60)} دقیقه بعد دوباره تلاش کنید.`,
      });
    }
    const secret = process.env.APP_SESSION_SECRET || '';
    if (!isAdminAuthConfigured() || !secret) {
      return res.status(503).json({ error: 'رمز مدیریت روی Vercel تنظیم نشده است.' });
    }
    const passwordCheck = verifyAdminPassword(String(req.body?.password ?? ''));
    if (!passwordCheck.ok) {
      await recordLoginFailure(ip);
      await appendAdminAuditLog({ action: 'login_failed', actor: 'anonymous', targetId: 'admin', detail: 'invalid_password' });
      return res.status(401).json({ error: 'رمز ورود نادرست است.' });
    }
    const totpSecret = (process.env.APP_ADMIN_TOTP_SECRET || '').trim();
    if (totpSecret) {
      const code = String(req.body?.totpCode ?? '');
      if (!verifyTotpCode(totpSecret, code)) {
        await recordLoginFailure(ip);
        await appendAdminAuditLog({ action: 'login_failed', actor: 'anonymous', targetId: 'admin', detail: 'invalid_totp' });
        return res.status(401).json({ error: 'کد دو مرحله‌ای (2FA) نادرست یا منقضی است.' });
      }
    }
    await clearLoginFailures(ip);
    const session = issueSessionCookie(res, secret);
    await appendAdminAuditLog({
      action: 'login',
      actor: 'admin',
      targetId: session.sid.slice(0, 8),
      detail: passwordCheck.needsMigration ? 'method=legacy-sha256 (upgrade to APP_PASSWORD_SCRYPT recommended)' : `method=${passwordCheck.method}`,
    });
    res.json({ ok: true, needsHashMigration: passwordCheck.needsMigration });
  });

  app.post('/api/admin/logout', async (_req, res) => {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    await appendAdminAuditLog({ action: 'logout', actor: 'admin', targetId: 'session', detail: 'logout' });
    res.json({ ok: true });
  });

  const requireAdmin: express.RequestHandler = (req, res, next) => {
    const session = getAdminSession(req);
    if (!session) return res.status(401).json({ error: 'لطفاً وارد پنل مدیریت شوید.' });
    const secret = process.env.APP_SESSION_SECRET || '';
    if (secret && shouldRotateSession(session)) {
      issueSessionCookie(res, secret);
      void appendAdminAuditLog({ action: 'session_rotated', actor: 'admin', targetId: session.sid.slice(0, 8), detail: 'auto_rotate' });
    }
    next();
  };

  mountVercelCloudRelay(app, requireAdmin);
  mountHwidResetRoutes(app, {
    requireAdmin,
    readLicenses: readLicensesBlob,
    writeLicenses: writeLicensesBlob,
  });

  app.use('/api/admin', requireAdmin);

  app.post('/api/admin/rotate-session', async (_req, res) => {
    const secret = process.env.APP_SESSION_SECRET || '';
    if (!secret) return res.status(503).json({ error: 'APP_SESSION_SECRET تنظیم نشده است.' });
    const session = issueSessionCookie(res, secret);
    await appendAdminAuditLog({ action: 'session_rotated', actor: 'admin', targetId: session.sid.slice(0, 8), detail: 'manual_rotate' });
    res.json({ ok: true, expiresAt: new Date(session.exp).toISOString() });
  });

  app.get('/api/admin/audit-log', async (req, res) => {
    const limit = Number(req.query.limit) || 100;
    const entries = await readAdminAuditLog(limit);
    res.json({ entries });
  });

  app.get('/api/public/sales-config', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await readSalesConfigBlob());
  });

  app.get('/api/admin/customers', async (_req, res) => {
    try {
      const [items, sales] = await Promise.all([readLicensesBlob(), readSalesConfigBlob()]);
      const nowMs = Date.now();
      const expiringLicenses = items
        .filter((item) => item.status === 'active' && item.expiresAt)
        .map((item) => ({
          lid: item.lid,
          customer: item.customer,
          plan: item.plan,
          expiresAt: item.expiresAt,
          daysRemaining: Math.ceil((Date.parse(item.expiresAt!) - nowMs) / 86_400_000),
        }))
        .filter((item) => Number.isFinite(item.daysRemaining) && item.daysRemaining >= 0 && item.daysRemaining <= 7)
        .sort((a, b) => a.daysRemaining - b.daysRemaining);
      res.json({ items, sales, expiringLicenses });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'خواندن اطلاعات ناموفق بود.' });
    }
  });

  app.post('/api/admin/sales-config', async (req, res) => {
    try {
      const b = req.body ?? {};
      const current = await readSalesConfigBlob();
      const next: AdminSalesConfig = {
        brandName: String(b.brandName ?? current.brandName).trim().slice(0, 120) || current.brandName,
        telegramUrl: String(b.telegramUrl ?? current.telegramUrl).trim().slice(0, 300),
        whatsappUrl: String(b.whatsappUrl ?? current.whatsappUrl).trim().slice(0, 300),
        phone: String(b.phone ?? current.phone).trim().slice(0, 40),
        supportNote: String(b.supportNote ?? current.supportNote).trim().slice(0, 400),
      };
      await writeSalesConfigBlob(next);
      await appendAdminAuditLog({ action: 'sales_config', actor: 'admin', targetId: 'sales-config', detail: 'updated sales channels' });
      res.json({ ok: true, config: next });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ذخیره تنظیمات فروش انجام نشد.' });
    }
  });

  app.post('/api/admin/licenses/issue', async (req, res) => {
    try {
      const privateKey = (process.env.LICENSE_PRIVATE_KEY || '').replace(/\\n/g, '\n');
      const cmkHex = (process.env.LICENSE_CMK_HEX || '').trim();
      if (!privateKey || cmkHex.length !== 64) {
        throw new Error('کلیدهای امضای لایسنس (LICENSE_PRIVATE_KEY / LICENSE_CMK_HEX) روی سرور Vercel تنظیم نشده‌اند.');
      }
      const cmk = Buffer.from(cmkHex, 'hex');
      const b = req.body ?? {};
      const hwidHash = normalizeHwid(String(b.hwid ?? ''));
      const customer = String(b.customer ?? '').trim();
      if (customer.length < 2) throw new Error('نام مشتری را وارد کنید.');
      const rawPlan = String(b.plan ?? 'pro').trim().toLowerCase();
      const plan = (
        rawPlan === 'standard' ? 'basic'
          : rawPlan === 'enterprise' ? 'team'
            : ['trial', 'basic', 'pro', 'team'].includes(rawPlan) ? rawPlan
              : 'pro'
      ) as LicensePlan;
      const rawDays = String(b.days ?? (plan === 'trial' ? '7' : '365'));
      let days: number | null = null;
      if (rawDays !== 'lifetime') {
        const parsed = Number(rawDays);
        if (!Number.isFinite(parsed) || parsed < 1 || parsed > 36500) {
          throw new Error('مدت اعتبار باید عددی بین ۱ تا ۳۶۵۰۰ روز یا lifetime باشد.');
        }
        days = Math.trunc(parsed);
      }
      const lid = `LIC-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(3).toString('hex').toUpperCase()}`;

      const token = issueLicenseToken({
        lid,
        customer,
        plan,
        hwidHash,
        days,
        cmk,
        privateKeyPem: privateKey,
      });

      const now = new Date();
      const record: CustomerLicenseRecord = {
        lid,
        lidHash: createHash('sha256').update(lid).digest('hex'),
        customer,
        phone: String(b.phone ?? '').trim(),
        note: String(b.note ?? '').trim(),
        plan,
        hwidCode: formatHwidCode(hwidHash),
        hwidHash,
        issuedAt: now.toISOString(),
        expiresAt: days === null ? null : new Date(now.getTime() + days * 86_400_000).toISOString(),
        status: 'active',
        token,
      };

      const existing = await readLicensesBlob();
      const updated = [record, ...existing];
      await writeLicensesBlob(updated);
      await appendAdminAuditLog({
        action: 'issue',
        actor: 'admin',
        targetId: lid,
        detail: `plan=${plan} days=${days ?? 'lifetime'}`,
      });
      res.status(201).json({ record, token });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'صدور لایسنس انجام نشد.' });
    }
  });

  app.post('/api/admin/licenses/:lid/revoke', async (req, res) => {
    try {
      const lid = String(req.params.lid);
      const items = await readLicensesBlob();
      if (!items.some((item) => item.lid === lid)) return res.status(404).json({ error: 'لایسنس یافت نشد.' });
      const updated = items.map((item) => (item.lid === lid ? { ...item, status: 'revoked' as const } : item));
      await writeLicensesBlob(updated);
      await appendAdminAuditLog({ action: 'revoke', actor: 'admin', targetId: lid, detail: 'revoked' });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ابطال ممکن نشد.' });
    }
  });

  app.post('/api/admin/licenses/:lid/restore', async (req, res) => {
    try {
      const lid = String(req.params.lid);
      const items = await readLicensesBlob();
      if (!items.some((item) => item.lid === lid)) return res.status(404).json({ error: 'لایسنس یافت نشد.' });
      const updated = items.map((item) => (item.lid === lid ? { ...item, status: 'active' as const } : item));
      await writeLicensesBlob(updated);
      await appendAdminAuditLog({ action: 'restore', actor: 'admin', targetId: lid, detail: 'restored' });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'بازیابی ممکن نشد.' });
    }
  });

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[vercel-admin]', err);
    res.status(500).json({ error: 'خطای داخلی سرور مدیریت' });
  });

  return app;
}
