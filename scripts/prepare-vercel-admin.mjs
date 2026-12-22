import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const out = resolve(root, 'dist/vercel-static');
rmSync(out, { recursive: true, force: true });
mkdirSync(resolve(out, 'fonts'), { recursive: true });

const fontSrc = resolve(root, 'src/web/public/fonts');
if (existsSync(fontSrc)) {
  cpSync(fontSrc, resolve(out, 'fonts'), { recursive: true });
}
console.log('Prepared dist/vercel-static (fonts only, no index.html shadowing /).');
