import { createHash, randomBytes } from 'node:crypto';
import type express from 'express';
import { formatHwidCode, issueLicenseToken, type LicensePlan } from '../shared/license.js';
import { appendAdminAuditLog } from './admin-security.js';

export interface HwidResetRequestRecord {
  id: string;
  lid: string;
  lidHash: string;
  newHwidHash: string;
  newHwidCode: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  resolvedAt?: string;
  replacementLid?: string;
}

const HWID_RESETS_BLOB = 'lead-radar-admin/hwid-resets.json';
const memResets: HwidResetRequestRecord[] = [];

async function readResets(): Promise<HwidResetRequestRecord[]> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) return memResets;
  try {
    const listRes = await fetch(`https://blob.vercel-storage.com?prefix=${encodeURIComponent(HWID_RESETS_BLOB)}`, {
      headers: { authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!listRes.ok) return memResets;
    const data = (await listRes.json()) as { blobs?: Array<{ pathname: string; url: string }> };
    const found = data.blobs?.find((b) => b.pathname === HWID_RESETS_BLOB);
    if (!found) return [];
    const fileRes = await fetch(found.url, { cache: 'no-store' });
    if (!fileRes.ok) return [];
    const parsed = await fileRes.json();
    return Array.isArray(parsed) ? (parsed as HwidResetRequestRecord[]) : [];
  } catch {
    return memResets;
  }
}

async function writeResets(items: HwidResetRequestRecord[]): Promise<void> {
  memResets.splice(0, memResets.length, ...items.slice(0, 200));
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) return;
  await fetch(`https://blob.vercel-storage.com/${HWID_RESETS_BLOB}`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json; charset=utf-8',
      'x-api-version': '7',
      'x-add-random-suffix': '0',
      'x-allow-overwrite': '1',
    },
    body: JSON.stringify(items.slice(0, 200), null, 2),
  });
}

function normalizeHwidHex(raw: string): string {
  const clean = raw.trim().replace(/^LRHW-/i, '');
  if (!/^[a-f0-9]{64}$/i.test(clean)) {
    throw new Error('کد HWID جدید باید ۶۴ نویسه هگز معتبر باشد.');
  }
  return clean.toLowerCase();
}

export function mountHwidResetRoutes(
  app: express.Express,
  deps: {
    requireAdmin: express.RequestHandler;
    readLicenses: () => Promise<Array<{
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
    }>>;
    writeLicenses: (records: Array<{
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
    }>) => Promise<void>;
  },
): void {
  // Public self-service submission (stores only IDs + reason, never leaks existing licenses)
  app.post('/api/public/hwid-reset-request', async (req, res) => {
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const lid = String(b.lid ?? '').trim();
      const reason = String(b.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
      if (lid.length < 4 || reason.length < 5) {
        return res.status(400).json({ error: 'شناسهٔ لایسنس و علت تغییر سخت‌افزار الزامی است.' });
      }
      const newHwidHash = normalizeHwidHex(String(b.newHwid ?? ''));
      const record: HwidResetRequestRecord = {
        id: `HWR-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(3).toString('hex').toUpperCase()}`,
        lid,
        lidHash: createHash('sha256').update(lid).digest('hex'),
        newHwidHash,
        newHwidCode: formatHwidCode(newHwidHash),
        reason,
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
      const existing = await readResets();
      await writeResets([record, ...existing]);
      res.status(201).json({
        id: record.id,
        status: record.status,
        message: 'درخواست انتقال HWID ثبت شد و در صف بررسی ادمین قرار گرفت.',
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ثبت درخواست ناموفق بود.' });
    }
  });

  app.get('/api/admin/hwid-reset-requests', deps.requireAdmin, async (_req, res) => {
    const requests = await readResets();
    res.json({ requests });
  });

  app.post('/api/admin/hwid-reset-requests/:id/approve', deps.requireAdmin, async (req, res) => {
    try {
      const reqId = String(req.params.id);
      const requests = await readResets();
      const target = requests.find((r) => r.id === reqId);
      if (!target) return res.status(404).json({ error: 'درخواست یافت نشد.' });
      if (target.status !== 'pending') return res.status(409).json({ error: 'این درخواست قبلاً بررسی شده است.' });

      const privateKey = (process.env.LICENSE_PRIVATE_KEY || '').replace(/\\n/g, '\n');
      const cmkHex = (process.env.LICENSE_CMK_HEX || '').trim();
      if (!privateKey || cmkHex.length !== 64) {
        return res.status(503).json({ error: 'کلیدهای امضای لایسنس روی سرور تنظیم نشده‌اند.' });
      }
      const licenses = await deps.readLicenses();
      const orig = licenses.find((l) => l.lid === target.lid || l.lidHash === target.lidHash);
      if (!orig) return res.status(404).json({ error: 'لایسنس اصلی یافت نشد.' });

      const remainingDays = orig.expiresAt
        ? Math.max(1, Math.ceil((Date.parse(orig.expiresAt) - Date.now()) / 86_400_000))
        : null;
      const newLid = `LIC-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(3).toString('hex').toUpperCase()}`;
      const token = issueLicenseToken({
        lid: newLid,
        customer: orig.customer,
        plan: orig.plan,
        hwidHash: target.newHwidHash,
        days: remainingDays,
        cmk: Buffer.from(cmkHex, 'hex'),
        privateKeyPem: privateKey,
      });

      const nowIso = new Date().toISOString();
      const replacement = {
        ...orig,
        lid: newLid,
        lidHash: createHash('sha256').update(newLid).digest('hex'),
        hwidHash: target.newHwidHash,
        hwidCode: target.newHwidCode,
        issuedAt: nowIso,
        status: 'active' as const,
        note: `${orig.note ? orig.note + ' | ' : ''}HWID reset from ${orig.lid}`,
        token,
      };
      const updatedLicenses = [
        replacement,
        ...licenses.map((l) => (l.lid === orig.lid ? { ...l, status: 'revoked' as const } : l)),
      ];
      await deps.writeLicenses(updatedLicenses);
      const updatedRequests = requests.map((r) =>
        r.id === reqId ? { ...r, status: 'approved' as const, resolvedAt: nowIso, replacementLid: newLid } : r,
      );
      await writeResets(updatedRequests);
      await appendAdminAuditLog({
        action: 'hwid_reset_approve',
        actor: 'admin',
        targetId: target.id,
        detail: `old=${orig.lid} new=${newLid}`,
      });
      res.json({ ok: true, replacementLid: newLid, token });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تأیید درخواست انجام نشد.' });
    }
  });

  app.post('/api/admin/hwid-reset-requests/:id/reject', deps.requireAdmin, async (req, res) => {
    const reqId = String(req.params.id);
    const requests = await readResets();
    const target = requests.find((r) => r.id === reqId);
    if (!target) return res.status(404).json({ error: 'درخواست یافت نشد.' });
    const updatedRequests = requests.map((r) =>
      r.id === reqId ? { ...r, status: 'rejected' as const, resolvedAt: new Date().toISOString() } : r,
    );
    await writeResets(updatedRequests);
    await appendAdminAuditLog({
      action: 'hwid_reset_reject',
      actor: 'admin',
      targetId: target.id,
      detail: `lid=${target.lid}`,
    });
    res.json({ ok: true });
  });
}
