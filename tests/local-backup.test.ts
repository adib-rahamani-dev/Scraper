import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { databaseBackup } from '../src/server/local-backup.js';
it('exports a consistent SQLite backup including committed WAL records without changing the original',async()=>{
  const folder=mkdtempSync(join(tmpdir(),'radar-backup-test-'));
  const source=new DatabaseSync(join(folder,'source.sqlite'));
  try {
    source.exec('PRAGMA journal_mode=WAL; CREATE TABLE contacts(id INTEGER, phone TEXT);');
    source.prepare('INSERT INTO contacts VALUES(1,?)').run('09123456789');
    const bytes=await databaseBackup(source);expect(bytes.subarray(0,15).toString()).toBe('SQLite format 3');
    const target=join(folder,'backup.sqlite');writeFileSync(target,bytes);
    const restored=new DatabaseSync(target);try{expect(restored.prepare('SELECT phone FROM contacts').get()).toEqual({phone:'09123456789'});}finally{restored.close();}
    expect(source.prepare('SELECT COUNT(*) n FROM contacts').get()).toEqual({n:1});
  }finally{source.close();rmSync(folder,{recursive:true,force:true});}
});
