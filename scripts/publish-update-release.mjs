import { readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { resolve, join, sep } from 'node:path';
import { createHash, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { github, releaseOwner, releaseRepo } from './release-github.mjs';
import { preparePublisher, signingKeyPath } from './prepare-update-publisher.mjs';
import { loadPublisherRevocations } from './license-cli.mjs';

const root = resolve(import.meta.dirname, '..');

async function repository() {
  const user = await github('/user');
  if (user.login !== releaseOwner) throw Error('The authenticated publisher is not the expected owner.');
  let repo;
  try {
    repo = await github(`/repos/${releaseOwner}/${releaseRepo}`);
  } catch (error) {
    if (!error.message.includes('404')) throw error;
    repo = await github('/user/repos', {
      method: 'POST',
      body: JSON.stringify({
        name: releaseRepo,
        description: 'Lead Radar Windows installer and signed encrypted update packages only. No user databases, credentials or browser sessions.',
        private: false,
        auto_init: true,
        has_issues: false,
        has_wiki: false,
      }),
    });
  }
  if (repo.private || !repo.permissions?.push) throw Error('The distribution repository must be public and writable; no existing repository visibility was changed.');
  return repo;
}

if (process.argv.includes('--prepare-repo')) {
  const repo = await repository();
  console.log(JSON.stringify({ repository: repo.html_url, private: repo.private, sourceRepositoryUnchanged: true }));
} else {
  const release = resolve(process.argv[2] || '');
  if (!release.startsWith(join(root, 'artifacts/windows') + sep)) throw Error('Use a generated and verified release directory.');
  const report = JSON.parse(readFileSync(join(release, 'package-report.json'), 'utf8'));
  if (!report.verification?.startsWith('PASS')) throw Error('Installer has not passed the embedded runtime test.');
  if (report.authenticodeSigned !== true) throw Error('Refusing to publish unsigned Windows release: package-report.json authenticodeSigned must be true.');
  if (!readFileSync(join(release, 'native-update-verification.txt'), 'utf8').startsWith('PASS')) throw Error('The native update flow has not passed verification.');
  if (!readFileSync(join(release, 'native-update-rollback-verification.txt'), 'utf8').startsWith('PASS')) throw Error('The rollback flow has not passed verification.');
  execFileSync(process.execPath, [join(root, 'scripts/verify-release-files.mjs'), release], { stdio: 'inherit' });

  const trust = preparePublisher();
  const version = JSON.parse(readFileSync(join(root, 'extension/manifest.json'), 'utf8')).version;
  const payload = join(release, `LeadRadar-payload-${version}.zip`);
  copyFileSync(join(release, 'payload.zip'), payload);
  const checksum = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

  const encInfoPath = join(release, 'release-encryption.json');
  const encInfo = existsSync(encInfoPath) ? JSON.parse(readFileSync(encInfoPath, 'utf8')) : null;
  const encFile = encInfo ? join(release, encInfo.encryptedFile) : null;
  const revokedIds = loadPublisherRevocations();

  const data = {
    format: 'lead-radar-release-v1',
    version,
    buildId: report.buildId,
    url: `https://github.com/${trust.repository}/releases/download/v${version}/LeadRadar-payload-${version}.zip`,
    bytes: readFileSync(payload).length,
    sha256: checksum(payload),
    ...(encInfo && encFile && existsSync(encFile)
      ? {
          encryptedUrl: `https://github.com/${trust.repository}/releases/download/v${version}/${encInfo.encryptedFile}`,
          encryptedBytes: encInfo.encryptedBytes,
          encryptedSha256: encInfo.encryptedSha256,
          releaseKeyWrapped: encInfo.releaseKeyWrapped,
        }
      : {}),
    revokedIds,
    changelog: 'لایسنس سخت‌افزاری، تحویل رمزنگاری‌شده پله‌ای، اتوآپدیت هوشمند، استودیو ارسال پیام پیام‌رسان‌ها و رابط کاربری جدید.',
  };

  const bytes = Buffer.from(JSON.stringify(data));
  const envelope = { payload: bytes.toString('base64'), signature: sign('RSA-SHA256', bytes, readFileSync(signingKeyPath)).toString('base64') };
  const manifest = join(release, 'update.json');
  writeFileSync(manifest, JSON.stringify(envelope));

  const candidateInstaller = report.installer && existsSync(report.installer) ? report.installer : join(root, 'artifacts', `LeadRadar-Setup-${version}-x64.exe`);
  const installer = candidateInstaller;
  const stubInstaller = report.stubInstaller && existsSync(report.stubInstaller) ? report.stubInstaller : join(release, `LeadRadar-Setup-Stub-${version}-x64.exe`);
  const candidateExtension = join(root, 'artifacts', `LeadRadar-Extension-${version}.zip`);
  const extension = existsSync(candidateExtension) ? candidateExtension : join(root, 'src/web/public/lead-radar-extension.zip');
  if (checksum(installer) !== report.sha256) throw Error('Installer hash differs from verification.');

  const files = [installer, ...(existsSync(stubInstaller) ? [stubInstaller] : []), extension, ...(encFile && existsSync(encFile) ? [encFile] : [payload]), manifest];
  const sums = join(release, 'SHA256SUMS.txt');
  writeFileSync(sums, files.map((path) => `${checksum(path)}  ${path.split(/[\\/]/).at(-1)}`).join('\n') + '\n');
  files.push(sums);

  await repository();
  const rawReleases = await github(`/repos/${trust.repository}/releases?per_page=100`);
  const releases = Array.isArray(rawReleases) ? rawReleases : rawReleases?.value || [];
  if (releases.some((r) => r.tag_name === 'v' + version && !r.draft)) throw Error('This version has already been published; release assets are immutable.');
  let published = releases.filter((r) => r.tag_name === 'v' + version && r.draft).sort((a, b) => (b.assets?.length || 0) - (a.assets?.length || 0) || b.id - a.id)[0];
  if (!published) {
    published = await github(`/repos/${trust.repository}/releases`, {
      method: 'POST',
      body: JSON.stringify({
        tag_name: 'v' + version,
        name: 'Lead Radar ' + version,
        draft: true,
        prerelease: false,
        body: 'Commercial encrypted release + stub bootstrap installer + signed auto-update manifest.',
      }),
    });
  }
  const rawAssets = await github(`/repos/${trust.repository}/releases/${published.id}/assets`);
  const assets = Array.isArray(rawAssets) ? rawAssets : Array.isArray(rawAssets?.value) ? rawAssets.value : rawAssets === null ? [] : null;
  if (!assets) throw Error('GitHub asset listing has an unexpected shape.');
  for (const path of files) {
    const name = path.split(/[\\/]/).at(-1);
    const size = readFileSync(path).length;
    const existing = assets.find((asset) => asset.name === name);
    if (existing) {
      if (existing.size !== size || existing.digest !== `sha256:${checksum(path)}`) throw Error('An existing draft asset differs: ' + name);
      continue;
    }
    console.log('Uploading ' + name + ' (' + size + ' bytes)');
    await github(`/repos/${trust.repository}/releases/${published.id}/assets`, {
      method: 'POST',
      upload: path,
      url: `https://uploads.github.com/repos/${trust.repository}/releases/${published.id}/assets?name=${encodeURIComponent(name)}`,
    });
  }
  const final = await github(`/repos/${trust.repository}/releases/${published.id}`, { method: 'PATCH', body: JSON.stringify({ tag_name: 'v' + version, draft: false }) });
  if (final.tag_name !== 'v' + version) throw Error('The published tag does not match the signed download URL; release verification is required.');
  console.log(JSON.stringify({ release: final.html_url, updateManifest: `https://github.com/${trust.repository}/releases/latest/download/update.json`, privateKeyPublished: false, sourceRepositoryUnchanged: true }));
}
