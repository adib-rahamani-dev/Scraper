import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {expect,it} from 'vitest';
import {verifyEnvelope,verifyDownload,compareVersions,allowedRedirect,inside,type UpdateTrust} from '../src/shared/update-security.js';
const pair=generateKeyPairSync('rsa',{modulusLength:2048});
const trust:UpdateTrust={format:'lead-radar-update-trust-v1',repository:'owner/releases',publicKey:pair.publicKey.export({type:'spki',format:'pem'}).toString(),extensionId:'a'.repeat(32),manifestKey:'fixture'};
const bytes=Buffer.from('verified archive fixture');
const release={format:'lead-radar-release-v1',version:'3.3.0',buildId:'3.3.0-20261020230000',url:'https://github.com/owner/releases/releases/download/v3.3.0/LeadRadar-payload-3.3.0.zip',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
const envelope=(value=release)=>{const data=Buffer.from(JSON.stringify(value));return {payload:data.toString('base64'),signature:sign('RSA-SHA256',data,pair.privateKey).toString('base64')};};
it('requires a pinned publisher signature, exact repository URL, length and SHA-256 before installation',()=>{
  const result=verifyEnvelope(envelope(),trust);expect(result.version).toBe('3.3.0');expect(()=>verifyDownload(bytes,result)).not.toThrow();
  expect(()=>verifyEnvelope({...envelope(),signature:Buffer.from('bad').toString('base64')},trust)).toThrow('امضا');
  expect(()=>verifyEnvelope(envelope({...release,url:'https://evil.example/payload.zip'}),trust)).toThrow('منبع');
  expect(()=>verifyDownload(Buffer.from('corrupt'),result)).toThrow('دست‌کاری');
});
it('rejects malformed signed metadata, rollback version ordering and untrusted redirects',()=>{
  for(const value of [{...release,bytes:150000001},{...release,buildId:'../data'},{...release,sha256:'x'}])expect(()=>verifyEnvelope(envelope(value),trust)).toThrow();
  expect(compareVersions('3.10.0','3.9.9')).toBe(1);expect(compareVersions('3.3.0','3.3.0')).toBe(0);expect(compareVersions('3.2.1','3.3.0')).toBe(-1);
  for(const url of ['http://github.com/owner/releases/releases/download/a','https://evil.example/a','https://github.com/other/repo/releases/x','https://user:password@github.com/owner/releases/releases/x'])expect(()=>allowedRedirect(url,trust.repository)).toThrow();
  expect(()=>allowedRedirect('https://release-assets.githubusercontent.com/file',trust.repository)).not.toThrow();
  expect(()=>inside('C:/workspace/app','../other')).toThrow();
});
