import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import { applicationDefault, initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const firebaseConfig = JSON.parse(
  readFileSync(path.join(__dirname, 'firebase-config.json'), 'utf8'),
);

const PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT || firebaseConfig.projectId;
const DATABASE_ID = process.env.FIRESTORE_DATABASE_ID || firebaseConfig.firestoreDatabaseId || 'lead-radar-admin-db';
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'adib49363@gmail.com').trim().toLowerCase();
const PORT = Number(process.env.PORT || 8080);

if (!getApps().length) {
  initializeApp({
    credential: applicationDefault(),
    projectId: PROJECT_ID,
  });
}

const auth = getAuth();
const db = getFirestore(DATABASE_ID);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", 'https://www.gstatic.com', 'https://apis.google.com'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'https://lh3.googleusercontent.com', 'https://*.googleusercontent.com'],
        connectSrc: [
          "'self'",
          'https://*.googleapis.com',
          'https://*.firebaseio.com',
          'https://identitytoolkit.googleapis.com',
          'https://securetoken.googleapis.com',
          `https://${firebaseConfig.authDomain}`,
        ],
        frameSrc: ["'self'", `https://${firebaseConfig.authDomain}`, 'https://accounts.google.com'],
      },
    },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  }),
);

app.use(express.json({ limit: '1mb' }));

function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

function normalizeHwid(input) {
  const clean = String(input || '').trim().replace(/^LRHW-/i, '');
  if (!clean) return { hwidCode: '', hwidHash: '' };
  if (!/^[a-f0-9]{64}$/i.test(clean)) {
    throw new Error('کد HWID باید ۶۴ کاراکتر هگز (با پیشوند LRHW- یا بدون آن) باشد.');
  }
  const lower = clean.toLowerCase();
  const formatted = `LRHW-${lower.slice(0, 8).toUpperCase()}-${lower.slice(8, 16).toUpperCase()}...`;
  return { hwidCode: formatted, hwidHash: sha256(lower) };
}

function safeUrl(input) {
  const s = String(input || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {
    return '';
  }
  return '';
}

function clip(val, max) {
  return String(val ?? '').trim().slice(0, max);
}

async function writeAudit(action, actorEmail, targetId, detail = '') {
  await db.collection('audit_logs').add({
    action: clip(action, 60),
    actorEmail: clip(actorEmail, 320),
    targetId: clip(targetId, 120),
    detail: clip(detail, 500),
    at: new Date().toISOString(),
  });
}

async function requireAdmin(req, res, next) {
  try {
    const header = String(req.headers.authorization || '');
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return res.status(401).json({ error: 'برای دسترسی باید ابتدا با حساب گوگل وارد شوید.' });
    }
    const decoded = await auth.verifyIdToken(match[1], true);
    const email = String(decoded.email || '').toLowerCase();
    if (!decoded.email_verified || email !== ADMIN_EMAIL) {
      return res.status(403).json({
        error: `حساب ${email || 'نامشخص'} دسترسی مدیریت ندارد. فقط اکانت مالک (${ADMIN_EMAIL}) مجاز است.`,
      });
    }
    req.adminUser = { uid: decoded.uid, email, name: decoded.name || email };
    next();
  } catch (err) {
    console.error('verifyIdToken failed:', err?.code || err?.message);
    return res.status(401).json({ error: 'نشست ورود نامعتبر یا منقضی است؛ دوباره وارد شوید.' });
  }
}

const DEFAULT_SALES_CONFIG = {
  brandName: 'رادار سرنخ (Lead Radar Studio)',
  telegramUrl: '',
  whatsappUrl: '',
  phone: '',
  supportNote: 'برای استعلام قیمت و دریافت کلید لایسنس با تیم فروش در ارتباط باشید.',
};

// --- Public endpoints (non-PII) ---
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'lead-radar-cloud-admin',
    projectId: PROJECT_ID,
    databaseId: DATABASE_ID,
    authMode: 'firebase-google-signin',
  });
});

app.get('/firebase-config.json', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    apiKey: firebaseConfig.apiKey,
    appId: firebaseConfig.appId,
    authDomain: firebaseConfig.authDomain,
    messagingSenderId: firebaseConfig.messagingSenderId,
    projectId: firebaseConfig.projectId,
    storageBucket: firebaseConfig.storageBucket,
    firestoreDatabaseId: DATABASE_ID,
  });
});

app.get('/api/public/revocations', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const snap = await db.collection('licenses').where('status', '==', 'revoked').get();
    const revokedHashes = snap.docs
      .map((d) => String(d.data().lidHash || ''))
      .filter((h) => /^[a-f0-9]{64}$/i.test(h));
    res.json({ revokedHashes, updatedAt: new Date().toISOString() });
  } catch (err) {
    console.error('revocations error:', err?.message);
    res.status(503).json({ error: 'فهرست ابطال موقتاً در دسترس نیست.' });
  }
});

app.get('/api/public/sales-config', async (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=60');
  try {
    const doc = await db.collection('config').doc('sales').get();
    if (!doc.exists) return res.json(DEFAULT_SALES_CONFIG);
    const d = doc.data() || {};
    res.json({
      brandName: d.brandName || DEFAULT_SALES_CONFIG.brandName,
      telegramUrl: d.telegramUrl || '',
      whatsappUrl: d.whatsappUrl || '',
      phone: d.phone || '',
      supportNote: d.supportNote || DEFAULT_SALES_CONFIG.supportNote,
    });
  } catch (err) {
    console.error('sales-config error:', err?.message);
    res.json(DEFAULT_SALES_CONFIG);
  }
});

// --- Admin endpoints (Firebase Google Sign-In ID token + verified owner email) ---
app.get('/api/admin/me', requireAdmin, (req, res) => {
  res.json({
    ok: true,
    user: req.adminUser,
    projectId: PROJECT_ID,
    databaseId: DATABASE_ID,
    signingNote:
      'کلید خصوصی امضای RSA روی پلن رایگان Starter Tier نگهداری نمی‌شود؛ می‌توانید لایسنس‌ها را اینجا مدیریت کنید و در صورت نیاز توکن امضاشده با npm run license:issue را در فیلد اختیاری بچسبانید.',
  });
});

app.get('/api/admin/overview', requireAdmin, async (_req, res) => {
  try {
    const [licSnap, resetSnap, resellerSnap] = await Promise.all([
      db.collection('licenses').get(),
      db.collection('hwid_resets').where('status', '==', 'pending').get(),
      db.collection('resellers').get(),
    ]);
    const now = Date.now();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const licenses = licSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const byPlan = { trial: 0, basic: 0, pro: 0, team: 0 };
    let active = 0;
    let revoked = 0;
    let expiringSoon = 0;
    for (const lic of licenses) {
      if (lic.plan in byPlan) byPlan[lic.plan]++;
      if (lic.status === 'active') active++;
      else revoked++;
      if (lic.status === 'active' && lic.expiresAt) {
        const exp = Date.parse(lic.expiresAt);
        if (Number.isFinite(exp) && exp >= now && exp - now <= sevenDaysMs) expiringSoon++;
      }
    }
    const paid = byPlan.basic + byPlan.pro + byPlan.team;
    const trialConversionPct = licenses.length > 0 ? Math.round((paid / licenses.length) * 100) : 0;
    res.json({
      total: licenses.length,
      active,
      revoked,
      expiringSoon,
      byPlan,
      paidCount: paid,
      trialConversionPct,
      pendingHwidResets: resetSnap.size,
      resellerCount: resellerSnap.size,
    });
  } catch (err) {
    console.error('overview error:', err?.message);
    res.status(500).json({ error: 'خطا در خواندن آمار از Firestore.' });
  }
});

app.get('/api/admin/licenses', requireAdmin, async (_req, res) => {
  try {
    const snap = await db.collection('licenses').orderBy('issuedAt', 'desc').limit(500).get();
    res.json({ items: snap.docs.map((d) => d.data()) });
  } catch (err) {
    console.error('licenses list error:', err?.message);
    res.status(500).json({ error: 'خطا در دریافت لیست لایسنس‌ها.' });
  }
});

app.post('/api/admin/licenses', requireAdmin, async (req, res) => {
  try {
    const customer = clip(req.body?.customer, 160);
    if (!customer) return res.status(400).json({ error: 'نام مشتری الزامی است.' });
    const plan = ['trial', 'basic', 'pro', 'team'].includes(req.body?.plan) ? req.body.plan : 'basic';
    const { hwidCode, hwidHash } = normalizeHwid(req.body?.hwidCode || '');
    const phone = clip(req.body?.phone, 40);
    const note = clip(req.body?.note, 1000);
    const resellerCode = clip(req.body?.resellerCode, 40).toUpperCase();
    const signedToken = clip(req.body?.signedToken, 4096);
    const rawDays = Number(req.body?.days || 0);
    const nowIso = new Date().toISOString();
    let expiresAt = null;
    if (req.body?.expiresAt) {
      const parsed = Date.parse(String(req.body.expiresAt));
      if (!Number.isFinite(parsed)) return res.status(400).json({ error: 'تاریخ انقضا نامعتبر است.' });
      expiresAt = new Date(parsed).toISOString();
    } else if (Number.isFinite(rawDays) && rawDays > 0) {
      expiresAt = new Date(Date.now() + rawDays * 86400_000).toISOString();
    } else if (plan === 'trial') {
      expiresAt = new Date(Date.now() + 7 * 86400_000).toISOString();
    }

    const lid = `LR-${randomBytes(6).toString('hex').toUpperCase()}`;
    const record = {
      lid,
      lidHash: sha256(lid),
      customer,
      phone,
      note,
      plan,
      hwidCode,
      hwidHash,
      resellerCode,
      status: 'active',
      issuedAt: nowIso,
      expiresAt,
      signedToken,
      updatedAt: nowIso,
      createdByEmail: req.adminUser.email,
    };
    await db.collection('licenses').doc(lid).set(record);
    await writeAudit('issue', req.adminUser.email, lid, `plan=${plan} customer=${customer}`);
    res.status(201).json({ item: record });
  } catch (err) {
    res.status(400).json({ error: err?.message || 'خطا در ثبت لایسنس.' });
  }
});

app.post('/api/admin/licenses/:lid/status', requireAdmin, async (req, res) => {
  try {
    const lid = clip(req.params.lid, 64);
    const nextStatus = req.body?.status === 'revoked' ? 'revoked' : req.body?.status === 'active' ? 'active' : '';
    if (!nextStatus) return res.status(400).json({ error: 'وضعیت باید active یا revoked باشد.' });
    const ref = db.collection('licenses').doc(lid);
    const doc = await ref.get();
    if (!doc.exists) return res.status(404).json({ error: 'لایسنس پیدا نشد.' });
    await ref.update({ status: nextStatus, updatedAt: new Date().toISOString() });
    await writeAudit(nextStatus === 'revoked' ? 'revoke' : 'restore', req.adminUser.email, lid, `status=${nextStatus}`);
    res.json({ ok: true, lid, status: nextStatus });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'خطا در تغییر وضعیت لایسنس.' });
  }
});

app.get('/api/admin/hwid-resets', requireAdmin, async (_req, res) => {
  try {
    const snap = await db.collection('hwid_resets').orderBy('createdAt', 'desc').limit(200).get();
    res.json({ items: snap.docs.map((d) => ({ id: d.id, ...d.data() })) });
  } catch (err) {
    res.status(500).json({ error: 'خطا در دریافت درخواست‌های ریست HWID.' });
  }
});

app.post('/api/admin/hwid-resets/:id/decide', requireAdmin, async (req, res) => {
  try {
    const id = clip(req.params.id, 100);
    const decision = req.body?.decision === 'approved' ? 'approved' : req.body?.decision === 'rejected' ? 'rejected' : '';
    if (!decision) return res.status(400).json({ error: 'تصمیم باید approved یا rejected باشد.' });
    const ref = db.collection('hwid_resets').doc(id);
    const doc = await ref.get();
    if (!doc.exists) return res.status(404).json({ error: 'درخواست پیدا نشد.' });
    const data = doc.data() || {};
    const nowIso = new Date().toISOString();
    await ref.update({ status: decision, reviewedAt: nowIso, reviewedByEmail: req.adminUser.email });
    if (decision === 'approved' && data.lid && data.newHwidCode) {
      const licRef = db.collection('licenses').doc(String(data.lid));
      const licDoc = await licRef.get();
      if (licDoc.exists) {
        let normalized = { hwidCode: clip(data.newHwidCode, 80), hwidHash: sha256(String(data.newHwidCode)) };
        try {
          normalized = normalizeHwid(data.newHwidCode);
        } catch {
          // keep formatted code if customer entered a partial prefix
        }
        await licRef.update({ ...normalized, updatedAt: nowIso });
      }
    }
    await writeAudit(`hwid_reset_${decision}`, req.adminUser.email, id, `lid=${data.lid || ''}`);
    res.json({ ok: true, id, status: decision });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'خطا در بررسی درخواست.' });
  }
});

app.get('/api/admin/resellers', requireAdmin, async (_req, res) => {
  try {
    const snap = await db.collection('resellers').orderBy('createdAt', 'desc').limit(200).get();
    res.json({ items: snap.docs.map((d) => d.data()) });
  } catch (err) {
    res.status(500).json({ error: 'خطا در خواندن لیست معرف‌ها.' });
  }
});

app.post('/api/admin/resellers', requireAdmin, async (req, res) => {
  try {
    const code = clip(req.body?.code, 40).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const name = clip(req.body?.name, 120);
    if (code.length < 2 || !name) return res.status(400).json({ error: 'کد معرف (حداقل ۲ کاراکتر انگلیسی) و نام الزامی است.' });
    const commissionPercent = Math.min(100, Math.max(0, Number(req.body?.commissionPercent || 0)));
    const ref = db.collection('resellers').doc(code);
    const existing = await ref.get();
    const record = {
      code,
      name,
      phone: clip(req.body?.phone, 40),
      commissionPercent: Number.isFinite(commissionPercent) ? commissionPercent : 0,
      note: clip(req.body?.note, 500),
      active: req.body?.active !== false,
      createdAt: existing.exists && existing.data()?.createdAt ? existing.data().createdAt : new Date().toISOString(),
    };
    await ref.set(record);
    await writeAudit('reseller_save', req.adminUser.email, code, `commission=${record.commissionPercent}%`);
    res.status(201).json({ item: record });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'خطا در ذخیرهٔ معرف.' });
  }
});

app.get('/api/admin/sales-config', requireAdmin, async (_req, res) => {
  try {
    const doc = await db.collection('config').doc('sales').get();
    res.json({ config: doc.exists ? { ...DEFAULT_SALES_CONFIG, ...doc.data() } : DEFAULT_SALES_CONFIG });
  } catch (err) {
    res.status(500).json({ error: 'خطا در خواندن تنظیمات فروش.' });
  }
});

app.put('/api/admin/sales-config', requireAdmin, async (req, res) => {
  try {
    const cfg = {
      brandName: clip(req.body?.brandName, 120) || DEFAULT_SALES_CONFIG.brandName,
      telegramUrl: safeUrl(req.body?.telegramUrl),
      whatsappUrl: safeUrl(req.body?.whatsappUrl),
      phone: clip(req.body?.phone, 40),
      supportNote: clip(req.body?.supportNote, 1000),
      updatedAt: new Date().toISOString(),
      updatedByEmail: req.adminUser.email,
    };
    await db.collection('config').doc('sales').set(cfg);
    await writeAudit('sales_config', req.adminUser.email, 'sales', cfg.brandName);
    res.json({ config: cfg });
  } catch (err) {
    res.status(500).json({ error: err?.message || 'خطا در ذخیرهٔ تنظیمات فروش.' });
  }
});

app.get('/api/admin/audit-log', requireAdmin, async (_req, res) => {
  try {
    const snap = await db.collection('audit_logs').orderBy('at', 'desc').limit(100).get();
    res.json({ items: snap.docs.map((d) => ({ id: d.id, ...d.data() })) });
  } catch (err) {
    res.status(500).json({ error: 'خطا در خواندن گزارش ممیزی.' });
  }
});

// Static admin UI
app.use(express.static(path.join(__dirname, 'public'), { index: false }));
app.get(['/', '/admin', '/admin/*splat'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Lead Radar Cloud Admin listening on 0.0.0.0:${PORT} (project=${PROJECT_ID}, db=${DATABASE_ID})`);
});
