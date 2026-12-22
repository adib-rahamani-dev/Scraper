import { resolve } from 'node:path';
import { bootstrapStubInstall } from './native-update-core.js';

async function main() {
  const root = resolve(process.env.LEAD_RADAR_INSTALL_ROOT || process.cwd());
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk));
  }
  const licenseToken = Buffer.concat(chunks).toString('utf8').trim();
  if (!licenseToken) {
    throw new Error('کد لایسنس ارسال نشد.');
  }
  const result = await bootstrapStubInstall(root, licenseToken);
  process.stdout.write(JSON.stringify({ ok: true, ...result }));
}

main().catch((error) => {
  process.stderr.write(error instanceof Error ? error.message : 'نصب اولیه از مخزن ممکن نشد.');
  process.exitCode = 1;
});
