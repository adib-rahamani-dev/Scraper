import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { validateArchiveEntryPaths } from '../src/shared/archive-safety.js';
// @ts-expect-error Build utility is intentionally native ESM, not application code.
import { extensionZip } from '../scripts/package-extension.mjs';

describe('archive path-safety validation (cross-platform)', () => {
  it('accepts safe nested paths and rejects traversal, absolute, ADS, reserved Windows names, trailing dots/spaces, and case-insensitive collisions', () => {
    expect(validateArchiveEntryPaths(['nested/code.js', 'assets/icon.png']).ok).toBe(true);
    const bad = [
      ['../escape.js'],
      ['nested/../../escape.js'],
      ['/absolute.js'],
      ['file:stream'],
      ['CON.txt'],
      ['folder./file.js'],
      ['folder /file.js'],
      ['nested/file.js', 'NESTED/FILE.js'],
    ];
    for (const names of bad) {
      expect(validateArchiveEntryPaths(names).ok).toBe(false);
    }
  });
});

describe.skipIf(process.platform !== 'win32')('ExtractUpdate.cs Windows binary verification', () => {
  let tool: string;
  let root: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'radar-archive-'));
    tool = join(root, 'ExtractUpdate.exe');
    execFileSync(
      join(process.env.WINDIR!, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
      [
        '/nologo',
        '/target:exe',
        '/reference:System.IO.Compression.dll',
        '/reference:System.IO.Compression.FileSystem.dll',
        '/out:' + tool,
        resolve('scripts/windows/ExtractUpdate.cs'),
      ],
    );
  });

  afterAll(() => {
    if (root) {
      try { rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  });

  it('extracts a valid archive but rejects traversal, aliases, devices and duplicate Windows paths before writing', () => {
    const valid = join(root, 'valid.zip');
    writeFileSync(valid, extensionZip([{ name: 'nested/code.js', data: Buffer.from('verified') }]));
    const target = join(root, 'valid');
    expect(spawnSync(tool, [valid, target]).status).toBe(0);
    expect(readFileSync(join(target, 'nested/code.js'), 'utf8')).toBe('verified');
    const bad = [['../escape.js'], ['nested/../../escape.js'], ['/absolute.js'], ['file:stream'], ['CON.txt'], ['folder./file.js'], ['nested/file.js', 'NESTED/FILE.js']];
    for (const [index, names] of bad.entries()) {
      const path = join(root, 'bad-' + index + '.zip');
      const output = join(root, 'bad-' + index);
      writeFileSync(path, extensionZip(names.map((name) => ({ name, data: Buffer.from('bad') }))));
      expect(spawnSync(tool, [path, output]).status).toBe(1);
      expect(existsSync(output)).toBe(false);
    }
  });
});
