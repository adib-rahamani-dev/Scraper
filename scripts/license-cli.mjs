import { createCipheriv, createHash, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const APP_LICENSE_SALT = 'LeadRadar::Commercial::HWID::KeyWrap::v1';
const root = resolve(import.meta.dirname, '..');
const publisherDir = join(process.env.LOCALAPPDATA || join(root, '.publisher'), 'LeadRadarPublisher');
const licensePrivatePath = join(publisherDir, 'license-private.pem');
const licensePublicJsonPath = join(root, 'license-public.json');
const cmkPath = join(publisherDir, 'content-master.key');
const ledgerPath = join(publisherDir, 'issued-licenses.json');
const revokedPublisherPath = join(publisherDir, 'revoked-licenses.json');

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? (process.argv[index + 1] ?? '') : '';
}

function formatHwidCode(hwidHash) {
  const clean = hwidHash.replace(/[^a-f0-9]/gi, '').toUpperCase().slice(0, 20);
  return `LR-${(clean.match(/.{1,4}/g) ?? []).join('-')}`;
}

function wrapContentMasterKey(cmk, hwidHash, licenseId) {
  const key = createHash('sha256').update(`${APP_LICENSE_SALT}::${hwidHash.toLowerCase()}::${licenseId}`).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(cmk), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64url');
}

export function ensurePublisherLicenseKeys() {
  mkdirSync(publisherDir, { recursive: true });
  if (!existsSync(licensePrivatePath) || !existsSync(cmkPath) || !existsSync(licensePublicJsonPath)) {
    if (existsSync(licensePublicJsonPath) && (!existsSync(licensePrivatePath) || !existsSync(cmkPath))) {
      throw new Error(
        `کلیدهای خصوصی ناشر در ${publisherDir} یافت نشد؛ از نسخه پشتیبان بازیابی کنید تا اعتماد لایسنس‌های قبلی از بین نرود.`,
      );
    }
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const cmk = randomBytes(32);
    writeFileSync(licensePrivatePath, privateKey, { mode: 0o600 });
    writeFileSync(cmkPath, cmk.toString('hex'), { mode: 0o600 });
    const jwk = createPublicKey(publicKey).export({ format: 'jwk' });
    const modB64 = Buffer.from(jwk.n, 'base64url').toString('base64');
    const expB64 = Buffer.from(jwk.e, 'base64url').toString('base64');
    const trust = {
      format: 'lead-radar-license-trust-v1',
      licensePublicKey: publicKey,
      licensePublicXml: `<RSAKeyValue><Modulus>${modB64}</Modulus><Exponent>${expB64}</Exponent></RSAKeyValue>`,
    };
    writeFileSync(licensePublicJsonPath, JSON.stringify(trust, null, 2) + '\n', 'utf8');
  }
  const privateKey = readFileSync(licensePrivatePath, 'utf8');
  const cmk = Buffer.from(readFileSync(cmkPath, 'utf8').trim(), 'hex');
  if (cmk.length !== 32) throw new Error('Invalid Content Master Key length.');
  const trust = JSON.parse(readFileSync(licensePublicJsonPath, 'utf8'));
  return { privateKey, cmk, trust };
}

export function loadPublisherRevocations() {
  if (!existsSync(revokedPublisherPath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(revokedPublisherPath, 'utf8'));
    return Array.isArray(parsed.revokedHashes) ? parsed.revokedHashes : [];
  } catch {
    return [];
  }
}

export function encryptPayloadForRelease(zipBuffer, cmk) {
  const releaseKey = randomBytes(32);
  const payloadIv = randomBytes(12);
  const payloadCipher = createCipheriv('aes-256-gcm', releaseKey, payloadIv);
  const encBody = Buffer.concat([payloadCipher.update(zipBuffer), payloadCipher.final()]);
  const encryptedBuffer = Buffer.concat([Buffer.from('LRENC1\0\0', 'ascii'), payloadIv, payloadCipher.getAuthTag(), encBody]);

  const wrapIv = randomBytes(12);
  const wrapCipher = createCipheriv('aes-256-gcm', cmk, wrapIv);
  const wrappedBody = Buffer.concat([wrapCipher.update(releaseKey), wrapCipher.final()]);
  const releaseKeyWrapped = Buffer.concat([wrapIv, wrapCipher.getAuthTag(), wrappedBody]).toString('base64');
  const encryptedSha256 = createHash('sha256').update(encryptedBuffer).digest('hex');
  return { encryptedBuffer, releaseKeyWrapped, encryptedSha256 };
}

function normalizeHwidArg(hwidArg) {
  const clean = hwidArg.trim().replace(/^LRHW-/i, '');
  if (/^[a-f0-9]{64}$/i.test(clean)) return clean.toLowerCase();
  throw new Error('لطفاً کد کامل HWID دستگاه مشتری (۶۴ کاراکتر هگز با پیشوند LRHW-) را وارد کنید.');
}

const cmd = process.argv[2] || 'help';

if (import.meta.filename === resolve(process.argv[1] || '')) {
  if (cmd === 'init') {
    const { trust } = ensurePublisherLicenseKeys();
    console.log(JSON.stringify({
      ok: true,
      publisherDir,
      publicTrustFile: licensePublicJsonPath,
      publicKeyPreview: trust.licensePublicKey.split('\n')[1]?.slice(0, 24) + '...',
    }, null, 2));
  } else if (cmd === 'issue') {
    const { privateKey, cmk, trust } = ensurePublisherLicenseKeys();
    const hwidHash = normalizeHwidArg(arg('hwid'));
    const customer = arg('customer') || 'مشتری رادار لید';
    const rawPlan = (arg('plan') || 'pro').trim().toLowerCase();
    const plan = rawPlan === 'standard' ? 'basic' : rawPlan === 'enterprise' ? 'team' : ['trial', 'basic', 'pro', 'team'].includes(rawPlan) ? rawPlan : 'pro';
    const daysRaw = arg('days');
    const days = daysRaw === 'lifetime' ? null : Math.max(1, Number(daysRaw || (plan === 'trial' ? 7 : 365)));
    const lid = arg('id') || `LIC-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(3).toString('hex').toUpperCase()}`;
    const now = new Date();
    const expiresAt = days === null ? null : new Date(now.getTime() + days * 86_400_000).toISOString();
    const payload = {
      v: 1,
      lid,
      customer,
      plan,
      hwidHash,
      issuedAt: now.toISOString(),
      expiresAt,
      maxOfflineDays: 30,
      features: plan === 'trial' ? ['scraper', 'extension', 'maps', 'crm', 'outreach', 'export'] : ['scraper', 'extension', 'outreach', 'maps', 'export', 'crm', 'scoring', 'sequences', 'analytics'],
      wrappedCmk: wrapContentMasterKey(cmk, hwidHash, lid),
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const signature = sign('RSA-SHA256', Buffer.from(`LR1.${encoded}`, 'utf8'), privateKey).toString('base64url');
    const token = `LR1.${encoded}.${signature}`;
    if (!verify('RSA-SHA256', Buffer.from(`LR1.${encoded}`, 'utf8'), trust.licensePublicKey, Buffer.from(signature, 'base64url'))) {
      throw new Error('Self-verification failed.');
    }

    const ledger = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, 'utf8')) : [];
    ledger.push({
      lid,
      lidHash: createHash('sha256').update(lid).digest('hex'),
      customer,
      plan,
      hwidCode: formatHwidCode(hwidHash),
      hwidHash,
      issuedAt: payload.issuedAt,
      expiresAt: payload.expiresAt,
    });
    writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2), 'utf8');

    console.log('\n=== LICENSE ISSUED ===');
    console.log('License ID :', lid);
    console.log('Customer   :', customer);
    console.log('Plan       :', plan);
    console.log('HWID Code  :', formatHwidCode(hwidHash));
    console.log('Expires    :', payload.expiresAt ?? 'Lifetime');
    console.log('\nLICENSE KEY (Send to customer):\n');
    console.log(token);
    console.log('');
  } else if (cmd === 'revoke') {
    ensurePublisherLicenseKeys();
    const id = arg('id').trim();
    if (!id) throw new Error('Specify --id LIC-...');
    const hash = /^[a-f0-9]{64}$/i.test(id) ? id.toLowerCase() : createHash('sha256').update(id).digest('hex');
    const current = loadPublisherRevocations();
    if (!current.includes(hash)) current.push(hash);
    writeFileSync(revokedPublisherPath, JSON.stringify({ revokedHashes: current, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
    console.log(JSON.stringify({ revoked: id, hash, totalRevoked: current.length }, null, 2));
  } else {
    console.log('Usage:');
    console.log('  node scripts/license-cli.mjs init');
    console.log('  node scripts/license-cli.mjs issue --hwid <LRHW-64hex> --customer "Name" --plan <trial|basic|pro|team> --days <7|14|365|lifetime>');
    console.log('  node scripts/license-cli.mjs revoke --id <LIC-ID>');
  }
}
