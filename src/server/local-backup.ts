import { backup, type DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
