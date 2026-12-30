import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Express } from 'express';
import { databaseBackup, verifySqliteBackupBuffer, type BackupVerificationReport } from './local-backup.js';

export interface BackupFileInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  sha256: string;
  kind: 'scheduled' | 'manual' | 'pre-restore';
}

export interface EncryptedArchiveEnvelope {
  format: 'lead-radar-enc-v1';
  cipher: 'aes-256-gcm';
  kdf: 'scrypt';
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
  createdAt: string;
}

const BACKUP_FILE_RE = /^lead-radar-(?:scheduled|manual|pre-restore)-[\dT-]+Z(?:-[a-f0-9]+)?\.sqlite$/;

function safeBackupPath(backupDir: string, filename: string): string {
  const clean = basename(filename);
  if (!BACKUP_FILE_RE.test(clean)) {
    throw new Error('نام فایل پشتیبان معتبر نیست.');
  }
  const root = resolve(backupDir);
  const full = resolve(join(root, clean));
  if (!full.startsWith(root)) {
    throw new Error('مسیر فایل پشتیبان خارج از پوشه مجاز است.');
  }
  return full;
}

function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function listBackups(backupDir: string): BackupFileInfo[] {
  if (!existsSync(backupDir)) return [];
  const files = readdirSync(backupDir)
    .filter((name) => BACKUP_FILE_RE.test(name))
    .map((filename) => {
      const full = join(backupDir, filename);
      const st = statSync(full);
      const kind: BackupFileInfo['kind'] = filename.includes('-pre-restore-')
        ? 'pre-restore'
        : filename.includes('-scheduled-')
          ? 'scheduled'
          : 'manual';
      const bytes = readFileSync(full);
      return {
        filename,
        sizeBytes: st.size,
        createdAt: st.mtime.toISOString(),
        sha256: sha256Hex(bytes),
        kind,
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.filename.localeCompare(a.filename));
  return files;
}

export function pruneBackups(backupDir: string, maxRetention = 14): string[] {
  const keep = Math.max(1, Math.min(365, Math.trunc(maxRetention)));
  const all = listBackups(backupDir);
  const removed: string[] = [];
  for (const old of all.slice(keep)) {
    try {
      unlinkSync(join(backupDir, old.filename));
      removed.push(old.filename);
    } catch { /* ignore */ }
  }
  return removed;
}

export async function createManagedBackup(
  db: DatabaseSync,
  backupDir: string,
  options: { kind?: BackupFileInfo['kind']; maxRetention?: number } = {},
): Promise<{ backup: BackupFileInfo; verification: BackupVerificationReport; pruned: string[] }> {
  const kind = options.kind ?? 'manual';
  const maxRetention = options.maxRetention ?? 14;
  mkdirSync(backupDir, { recursive: true });
  const bytes = await databaseBackup(db);
  const verification = await verifySqliteBackupBuffer(bytes);
  if (!verification.ok) {
    throw new Error(`بررسی سلامت فایل پشتیبان ناموفق بود: ${verification.integrityCheck}`);
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const rand = randomBytes(3).toString('hex');
  const filename = `lead-radar-${kind}-${stamp}-${rand}.sqlite`;
  const target = join(backupDir, filename);
  const tmp = `${target}.tmp`;
  writeFileSync(tmp, bytes);
  renameSync(tmp, target);
  const st = statSync(target);
  const pruned = kind === 'pre-restore' ? [] : pruneBackups(backupDir, maxRetention);
  return {
    backup: {
      filename,
      sizeBytes: st.size,
      createdAt: st.mtime.toISOString(),
      sha256: verification.sha256,
      kind,
    },
    verification,
    pruned,
  };
}

export async function verifyStoredBackup(backupDir: string, filename: string): Promise<{ bytes: Buffer; report: BackupVerificationReport }> {
  const full = safeBackupPath(backupDir, filename);
  if (!existsSync(full)) {
    throw new Error('فایل پشتیبان انتخاب‌شده یافت نشد.');
  }
  const bytes = readFileSync(full);
  const report = await verifySqliteBackupBuffer(bytes);
  if (!report.ok) {
    throw new Error(`یکپارچگی فایل پشتیبان تأیید نشد (${report.integrityCheck}).`);
  }
  return { bytes, report };
}

export async function restoreStoredBackup(
  db: DatabaseSync,
  backupDir: string,
  filename: string,
  targetDbPath: string,
  options: { reopenFn?: () => void } = {},
): Promise<{ safetyBackup: BackupFileInfo; restoredFrom: string; report: BackupVerificationReport }> {
  const { bytes, report } = await verifyStoredBackup(backupDir, filename);
  const safety = await createManagedBackup(db, backupDir, { kind: 'pre-restore', maxRetention: 50 });

  // Flush WAL cleanly and write verified backup bytes atomically into place.
  try { db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch { /* ignore */ }
  const tmp = `${targetDbPath}.restore-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, bytes);
  try { db.close(); } catch { /* ignore */ }
  for (const suffix of ['-wal', '-shm']) {
    try { if (existsSync(targetDbPath + suffix)) unlinkSync(targetDbPath + suffix); } catch { /* ignore */ }
  }
  renameSync(tmp, targetDbPath);
  options.reopenFn?.();
  return { safetyBackup: safety.backup, restoredFrom: filename, report };
}

export function encryptExportArchive(payload: Buffer, password: string): EncryptedArchiveEnvelope {
  const cleanPass = String(password ?? '');
  if (cleanPass.length < 8) {
    throw new Error('رمز عبور آرشیو رمزگذاری‌شده باید حداقل ۸ نویسه باشد.');
  }
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(cleanPass, salt, 32, { N: 16384, r: 8, p: 1 });
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    format: 'lead-radar-enc-v1',
    cipher: 'aes-256-gcm',
    kdf: 'scrypt',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    createdAt: new Date().toISOString(),
  };
}

export function decryptExportArchive(envelope: EncryptedArchiveEnvelope, password: string): Buffer {
  if (!envelope || envelope.format !== 'lead-radar-enc-v1' || envelope.cipher !== 'aes-256-gcm') {
    throw new Error('فرمت فایل آرشیو رمزگذاری‌شده معتبر نیست.');
  }
  const cleanPass = String(password ?? '');
  if (!cleanPass) throw new Error('رمز عبور الزامی است.');
  try {
    const salt = Buffer.from(envelope.salt, 'base64');
    const iv = Buffer.from(envelope.iv, 'base64');
    const tag = Buffer.from(envelope.tag, 'base64');
    const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
    const key = scryptSync(cleanPass, salt, 32, { N: 16384, r: 8, p: 1 });
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('رمز عبور نادرست است یا فایل آرشیو آسیب دیده است.');
  }
}

/**
 * Marks any runs left in `running` state after a crash or power loss back to
 * `queued` so they can resume safely without losing progress.
 */
export function recoverInterruptedRuns(db: DatabaseSync): number[] {
  const rows = db.prepare("SELECT id FROM runs WHERE status = 'running'").all() as unknown as Array<{ id: number }>;
  if (!rows.length) return [];
  const ids = rows.map((r) => Number(r.id));
  const stmt = db.prepare(
    "UPDATE runs SET status = 'queued', message = 'بازیابی خودکار پس از قطع ناگهانی برنامه؛ آماده ادامه' WHERE id = ?",
  );
  for (const id of ids) stmt.run(id);
  return ids;
}

export function startBackupScheduler(
  getDb: () => DatabaseSync,
  backupDir: string,
  options: { intervalMs?: number; maxRetention?: number } = {},
): NodeJS.Timeout {
  const intervalMs = Math.max(60_000, options.intervalMs ?? 12 * 60 * 60 * 1000);
  const maxRetention = options.maxRetention ?? 14;
  const timer = setInterval(() => {
    void createManagedBackup(getDb(), backupDir, { kind: 'scheduled', maxRetention }).catch((err) => {
      console.error('[backup-scheduler]', err instanceof Error ? err.message : err);
    });
  }, intervalMs);
  timer.unref?.();
  return timer;
}

export function installDataSafetyRoutes(
  app: Express,
  deps: { getDb: () => DatabaseSync; backupDir: string; dbPath: string; reopenFn?: () => void },
): void {
  app.get('/api/backups', (_req, res) => {
    res.json({ backups: listBackups(deps.backupDir), backupDir: deps.backupDir });
  });

  app.post('/api/backups/run', async (_req, res) => {
    try {
      const result = await createManagedBackup(deps.getDb(), deps.backupDir, { kind: 'manual', maxRetention: 14 });
      res.status(201).json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'ایجاد پشتیبان ناموفق بود.' });
    }
  });

  app.post('/api/backups/restore', async (req, res) => {
    try {
      const filename = String((req.body as { filename?: unknown })?.filename ?? '').trim();
      if (!filename) return res.status(400).json({ error: 'نام فایل پشتیبان را انتخاب کنید.' });
      const result = await restoreStoredBackup(deps.getDb(), deps.backupDir, filename, deps.dbPath, {
        reopenFn: deps.reopenFn,
      });
      res.json({
        ok: true,
        ...result,
        message: 'پایگاه داده با موفقیت و پس از بررسی یکپارچگی بازیابی شد. نسخهٔ ایمنی قبل از بازیابی نیز ذخیره شد.',
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'بازیابی پشتیبان ناموفق بود.' });
    }
  });

  app.post('/api/exports/encrypted', async (req, res) => {
    try {
      const password = String((req.body as { password?: unknown })?.password ?? '');
      const sqliteBytes = await databaseBackup(deps.getDb());
      const envelope = encryptExportArchive(sqliteBytes, password);
      const stamp = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="lead-radar-encrypted-${stamp}.lrenc.json"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(JSON.stringify(envelope, null, 2));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ساخت آرشیو رمزگذاری‌شده ناموفق بود.' });
    }
  });

  app.post('/api/exports/decrypt-verify', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { archive?: EncryptedArchiveEnvelope; password?: string };
      const plain = decryptExportArchive(body.archive!, String(body.password ?? ''));
      const report = await verifySqliteBackupBuffer(plain);
      res.json({ ok: report.ok, report });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'رمزگشایی یا بررسی آرشیو ناموفق بود.' });
    }
  });
}
