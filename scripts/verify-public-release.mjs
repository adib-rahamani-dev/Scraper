import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {resolve,join,sep} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {github} from './release-github.mjs';
import {verifyEnvelope} from '../dist/server/src/shared/update-security.js';
const workspace=resolve(import.meta.dirname,'..'),release=resolve(process.argv[2]||'');assert.ok(release.startsWith(join(workspace,'artifacts/windows')+sep));
const report=JSON.parse(readFileSync(join(release,'package-report.json'),'utf8')),trust=JSON.parse(readFileSync(join(workspace,'update-public.json'),'utf8'));
const version=JSON.parse(readFileSync(join(workspace,'extension/manifest.json'),'utf8')).version;
const publicRelease=await github(`/repos/${trust.repository}/releases/tags/v${version}`);assert.equal(publicRelease.draft,false);
const paths=[join(workspace,`artifacts/LeadRadar-Setup-${version}-x64.exe`),join(workspace,`artifacts/LeadRadar-Extension-${version}.zip`),join(release,`LeadRadar-payload-${version}.zip`),join(release,'update.json'),join(release,'SHA256SUMS.txt')];
for(const path of paths){const name=path.split(/[\\/]/).at(-1),asset=publicRelease.assets.find(item=>item.name===name);assert.equal(asset.state,'uploaded');assert.equal(asset.digest,'sha256:'+createHash('sha256').update(readFileSync(path)).digest('hex'));}
const downloaded=join(release,'public-update-'+Date.now()+'.json');execFileSync(join(release,'payload/FetchUpdate.exe'),[`https://github.com/${trust.repository}/releases/latest/download/update.json`,downloaded,'20000'],{windowsHide:true,timeout:120000});
const manifest=verifyEnvelope(JSON.parse(readFileSync(downloaded,'utf8')),trust);assert.equal(manifest.buildId,report.buildId);assert.equal(manifest.sha256,createHash('sha256').update(readFileSync(join(release,'payload.zip'))).digest('hex'));
const root=join(release,'verification-final'),message=Buffer.from(JSON.stringify({command:'check'})),header=Buffer.alloc(4);header.writeUInt32LE(message.length);
const output=execFileSync(join(root,'NativeHost.exe'),['chrome-extension://'+trust.extensionId+'/'],{input:Buffer.concat([header,message]),windowsHide:true,timeout:120000,env:{...process.env,NODE_NO_WARNINGS:'1'}});const result=JSON.parse(output.subarray(4).toString('utf8'));assert.equal(result.result.available,false);assert.equal(result.result.version,version);
writeFileSync(join(release,'public-release-verification.txt'),'PASS: all five public GitHub assets match local SHA-256 digests; anonymous Windows download verified the signed manifest; real native host check retrieved latest version without a GitHub account.\n');
console.log(readFileSync(join(release,'public-release-verification.txt'),'utf8'));
