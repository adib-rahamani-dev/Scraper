import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Resolves Windows Authenticode signing configuration strictly from environment
 * variables / OS certificate store (never hardcoded secrets or committed PFX).
 */
export function resolveSigningConfig(env = process.env, argv = process.argv) {
  const isReleaseBuild = env.LEAD_RADAR_RELEASE_BUILD === '1';
  const allowUnsignedFlag = argv.includes('--allow-unsigned-dev') || env.LEAD_RADAR_ALLOW_UNSIGNED_DEV === '1';
  const timestampUrl = (env.LEAD_RADAR_SIGN_TIMESTAMP_URL || 'http://timestamp.digicert.com').trim();
  const signtool = (env.LEAD_RADAR_SIGNTOOL_PATH || 'signtool.exe').trim();

  const thumbprint = (env.LEAD_RADAR_SIGN_THUMBPRINT || '').trim().replace(/\s+/g, '');
  const subject = (env.LEAD_RADAR_SIGN_SUBJECT || '').trim();
  const pfxPath = (env.LEAD_RADAR_SIGN_PFX_PATH || '').trim();
  const pfxBase64 = (env.LEAD_RADAR_SIGN_PFX_BASE64 || '').trim();
  const pfxPassword = env.LEAD_RADAR_SIGN_PFX_PASSWORD || '';

  if (thumbprint) {
    return { enabled: true, mode: 'cert-store-thumbprint', thumbprint, timestampUrl, signtool, isReleaseBuild };
  }
  if (subject) {
    return { enabled: true, mode: 'cert-store-subject', subject, timestampUrl, signtool, isReleaseBuild };
  }
  if (pfxPath) {
    return { enabled: true, mode: 'pfx-path', pfxPath, pfxPassword, timestampUrl, signtool, isReleaseBuild };
  }
  if (pfxBase64) {
    return { enabled: true, mode: 'pfx-base64', pfxBase64, pfxPassword, timestampUrl, signtool, isReleaseBuild };
  }

  if (isReleaseBuild) {
    throw new Error(
      'Authenticode signing is REQUIRED for release builds (LEAD_RADAR_RELEASE_BUILD=1). ' +
      'Provide LEAD_RADAR_SIGN_THUMBPRINT, LEAD_RADAR_SIGN_SUBJECT, LEAD_RADAR_SIGN_PFX_PATH, or LEAD_RADAR_SIGN_PFX_BASE64 from your secret store.',
    );
  }
  if (!allowUnsignedFlag) {
    throw new Error(
      'Missing Authenticode signing configuration. Set LEAD_RADAR_SIGN_THUMBPRINT / LEAD_RADAR_SIGN_PFX_PATH / LEAD_RADAR_SIGN_PFX_BASE64, ' +
      'or pass --allow-unsigned-dev (or LEAD_RADAR_ALLOW_UNSIGNED_DEV=1) ONLY for local development builds.',
    );
  }
  return { enabled: false, mode: 'unsigned-dev', timestampUrl, signtool, isReleaseBuild: false };
}

/**
 * Signs and verifies a Windows executable using signtool.exe.
 * Never persists base64 PFX contents outside an ephemeral 0o600 temp directory.
 */
export function signWindowsExecutable(filePath, options = {}) {
  const env = options.env ?? process.env;
  const argv = options.argv ?? process.argv;
  const runner = options.execFileSyncImpl ?? execFileSync;
  const target = resolve(filePath);
  const config = resolveSigningConfig(env, argv);

  if (!config.enabled) {
    return { signed: false, mode: config.mode, file: target };
  }
  if (!existsSync(target)) {
    throw new Error(`Cannot sign missing binary: ${target}`);
  }
  if ((options.platform ?? process.platform) !== 'win32' && !options.execFileSyncImpl) {
    throw new Error('Windows Authenticode signing via signtool.exe requires a Windows host.');
  }

  let tempDir = null;
  try {
    const args = ['sign', '/fd', 'SHA256', '/td', 'SHA256', '/tr', config.timestampUrl];
    if (config.mode === 'cert-store-thumbprint') {
      args.push('/sha1', config.thumbprint);
    } else if (config.mode === 'cert-store-subject') {
      args.push('/n', config.subject);
    } else if (config.mode === 'pfx-path') {
      if (!existsSync(config.pfxPath)) {
        throw new Error(`Signing PFX file does not exist: ${config.pfxPath}`);
      }
      args.push('/f', config.pfxPath);
      if (config.pfxPassword) args.push('/p', config.pfxPassword);
    } else if (config.mode === 'pfx-base64') {
      tempDir = mkdtempSync(join(tmpdir(), 'lr-sign-'));
      const tempPfx = join(tempDir, 'cert.pfx');
      writeFileSync(tempPfx, Buffer.from(config.pfxBase64, 'base64'), { mode: 0o600 });
      args.push('/f', tempPfx);
      if (config.pfxPassword) args.push('/p', config.pfxPassword);
    }
    args.push('/d', 'Lead Radar Studio', target);

    runner(config.signtool, args, { stdio: 'inherit' });
    runner(config.signtool, ['verify', '/pa', '/v', target], { stdio: 'inherit' });

    return { signed: true, mode: config.mode, file: target };
  } finally {
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  }
}

if (import.meta.filename === resolve(process.argv[1] || '')) {
  const files = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
  if (!files.length) {
    console.error('Usage: node scripts/sign-windows-binaries.mjs <exe1> [exe2 ...] [--allow-unsigned-dev]');
    process.exit(1);
  }
  const results = files.map((file) => signWindowsExecutable(file));
  console.log(JSON.stringify({ ok: true, results }, null, 2));
}
