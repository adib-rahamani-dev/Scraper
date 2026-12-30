import { createHash } from 'node:crypto';
import { backup, DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REQUIRED_TABLES = ['leads', 'projects', 'runs', 'captured_ads', 'app_settings'] as const;

export type BackupVerificationReport = {
  ok: boolean;
  integrityCheck: string;
  sha256: string;
  bytes: number;
  requiredTablesPresent: boolean;
  missingTables: string[];
  tableCounts: Record<string, number>;
  verifiedAt: string;
};

export type BackupRestoreProof = BackupVerificationReport & {
  matchesLiveDb: boolean;
  liveCounts: Record<string, number>;
  mismatches: string[];
};

export async function databaseBackup(db: DatabaseSync): Promise<Buffer> {
  const folder = await mkdtemp(join(tmpdir(), 'lead-radar-backup-'));
  try {
    // SQLite's backup API includes committed WAL data without closing the app.
    const path = join(folder, 'lead-radar.sqlite');
    await backup(db, path);
    return await readFile(path);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export async function verifySqliteBackupBuffer(bytes: Buffer): Promise<BackupVerificationReport> {
  if (!Buffer.isBuffer(bytes) || bytes.length < 100) {
    throw new Error('فایل پشتیبان SQLite خالی یا نامعتبر است.');
  }
  const header = bytes.subarray(0, 16).toString('utf8');
  if (header !== 'SQLite format 3\0') {
    throw new Error('ساختار فایل انتخاب‌شده یک پایگاه دادهٔ معتبر SQLite نیست.');
  }

  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const folder = await mkdtemp(join(tmpdir(), 'lead-radar-verify-'));
  const filePath = join(folder, 'verify.sqlite');
  let checkDb: DatabaseSync | null = null;
  try {
    await writeFile(filePath, bytes);
    checkDb = new DatabaseSync(filePath, { readOnly: true });
    const integrityRow = checkDb.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
    const integrityCheck = String(integrityRow?.integrity_check ?? 'unknown');

    const tablesRows = checkDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>;
    const existingTables = new Set(tablesRows.map((r) => r.name));
    const missingTables = REQUIRED_TABLES.filter((t) => !existingTables.has(t));
    const tableCounts: Record<string, number> = {};
    for (const table of REQUIRED_TABLES) {
      if (!existingTables.has(table)) continue;
      const row = checkDb.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number };
      tableCounts[table] = Number(row.n ?? 0);
    }

    const requiredTablesPresent = missingTables.length === 0;
    const ok = integrityCheck === 'ok' && requiredTablesPresent;
    return {
      ok,
      integrityCheck,
      sha256,
      bytes: bytes.length,
      requiredTablesPresent,
      missingTables: [...missingTables],
      tableCounts,
      verifiedAt: new Date().toISOString(),
    };
  } finally {
    try { checkDb?.close(); } catch { /* ignore */ }
    await rm(folder, { recursive: true, force: true });
  }
}

export async function runLiveBackupRestoreProof(db: DatabaseSync): Promise<BackupRestoreProof> {
  const bytes = await databaseBackup(db);
  const report = await verifySqliteBackupBuffer(bytes);
  const liveCounts: Record<string, number> = {};
  const mismatches: string[] = [];

  for (const table of ['leads', 'projects', 'captured_ads'] as const) {
    try {
      const liveRow = db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number };
      const liveVal = Number(liveRow.n ?? 0);
      liveCounts[table] = liveVal;
      const backupVal = report.tableCounts[table] ?? -1;
      if (liveVal !== backupVal) {
        mismatches.push(`${table}: زنده=${liveVal}، پشتیبان=${backupVal}`);
      }
    } catch {
      mismatches.push(`${table}: خطا در خواندن تعداد زنده`);
    }
  }

  const matchesLiveDb = mismatches.length === 0;
  return {
    ...report,
    ok: report.ok && matchesLiveDb,
    matchesLiveDb,
    liveCounts,
    mismatches,
  };
}

