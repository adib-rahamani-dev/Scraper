import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createManagedBackup,
  decryptExportArchive,
  encryptExportArchive,
  installDataSafetyRoutes,
  listBackups,
  recoverInterruptedRuns,
  restoreStoredBackup,
} from '../src/server/data-safety.js';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-data-safety-'));
const dbFile = join(tempDir, 'live.db');
const backupDir = join(tempDir, 'backups');

function createTestDb(path: string): DatabaseSync {
  const conn = new DatabaseSync(path);
  conn.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER, status TEXT, message TEXT);
    CREATE TABLE IF NOT EXISTS leads (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, phone TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS captured_ads (id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT);
    CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT);
  `);
  return conn;
}

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('data safety (Item 4)', () => {
  it('creates verified SQLite backups with retention pruning', async () => {
    const conn = createTestDb(dbFile);
    conn.prepare('INSERT INTO projects (name) VALUES (?)').run('پروژه اول');
    conn.prepare('INSERT INTO leads (title, phone) VALUES (?, ?)').run('سرنخ تست', '09000001001');

    for (let i = 0; i < 4; i++) {
      await createManagedBackup(conn, backupDir, { kind: 'scheduled', maxRetention: 2 });
    }
    const list = listBackups(backupDir);
    expect(list).toHaveLength(2);
    expect(list[0]?.sha256.length).toBe(64);
    conn.close();
  });

  it('restores a verified backup with pre-restore safety snapshot and blocks traversal', async () => {
    let conn = createTestDb(dbFile);
    const snap = await createManagedBackup(conn, backupDir, { kind: 'manual', maxRetention: 10 });
    conn.prepare('INSERT INTO leads (title, phone) VALUES (?, ?)').run('بعد از پشتیبان', '09000001002');
    expect((conn.prepare('SELECT COUNT(*) as n FROM leads').get() as { n: number }).n).toBe(2);

    await expect(restoreStoredBackup(conn, backupDir, '../evil.sqlite', dbFile)).rejects.toThrow();

    const restored = await restoreStoredBackup(conn, backupDir, snap.backup.filename, dbFile, {
      reopenFn: () => {
        conn = new DatabaseSync(dbFile);
      },
    });
    expect(restored.safetyBackup.kind).toBe('pre-restore');
    expect((conn.prepare('SELECT COUNT(*) as n FROM leads').get() as { n: number }).n).toBe(1);
    conn.close();
  });

  it('encrypts/decrypts export archives with AES-256-GCM + scrypt and rejects wrong password or tampering', () => {
    const payload = Buffer.from('SQLite format 3\0test-secret-payload');
    expect(() => encryptExportArchive(payload, 'short')).toThrow();
    const env = encryptExportArchive(payload, 'StrongPass!2026');
    expect(env.format).toBe('lead-radar-enc-v1');
    expect(decryptExportArchive(env, 'StrongPass!2026').equals(payload)).toBe(true);
    expect(() => decryptExportArchive(env, 'WrongPass!2026')).toThrow();
    const tampered = { ...env, ciphertext: Buffer.from('tampered').toString('base64') };
    expect(() => decryptExportArchive(tampered, 'StrongPass!2026')).toThrow();
  });

  it('recovers interrupted running jobs back to queued on restart', () => {
    const conn = createTestDb(join(tempDir, 'queue.db'));
    conn.prepare('INSERT INTO runs (project_id, status, message) VALUES (1, ?, ?)').run('running', 'در حال اجرا');
    conn.prepare('INSERT INTO runs (project_id, status, message) VALUES (1, ?, ?)').run('completed', 'تمام');
    const recovered = recoverInterruptedRuns(conn);
    expect(recovered).toHaveLength(1);
    const statuses = conn.prepare('SELECT status FROM runs ORDER BY id').all() as Array<{ status: string }>;
    expect(statuses.map((s) => s.status)).toEqual(['queued', 'completed']);
    conn.close();
  });

  it('serves encrypted backup archive export and decrypt-verify HTTP routes', async () => {
    const conn = createTestDb(dbFile);
    const app = express();
    app.use(express.json({ limit: '10mb' }));
    installDataSafetyRoutes(app, { getDb: () => conn, backupDir, dbPath: dbFile });

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const encRes = await fetch(`${base}/api/exports/encrypted`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'ArchivePassword!99' }),
      });
      expect(encRes.status).toBe(200);
      expect(encRes.headers.get('content-disposition')).toContain('.lrenc.json');
      const archive = await encRes.json();

      const verifyRes = await fetch(`${base}/api/exports/decrypt-verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ archive, password: 'ArchivePassword!99' }),
      });
      expect(verifyRes.status).toBe(200);
      const verified = (await verifyRes.json()) as { ok: boolean; report: { integrityCheck: string } };
      expect(verified.ok).toBe(true);
      expect(verified.report.integrityCheck).toBe('ok');
    } finally {
      server.close();
      conn.close();
    }
  });
});
