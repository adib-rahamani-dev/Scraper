import {createHash,verify} from 'node:crypto';
import {resolve,sep} from 'node:path';
export type UpdateTrust={format:string;repository:string;publicKey:string;extensionId:string;manifestKey:string};
export type SignedUpdate={
  format:'lead-radar-release-v1';
  version:string;
  buildId:string;
  url:string;
  bytes:number;
  sha256:string;
  encryptedUrl?:string;
  encryptedBytes?:number;
  encryptedSha256?:string;
  releaseKeyWrapped?:string;
  revokedIds?:string[];
  changelog?:string;
};
export function compareVersions(a:string,b:string){
  if(!/^\d+\.\d+\.\d+$/.test(a)||!/^\d+\.\d+\.\d+$/.test(b))throw Error('نسخهٔ به‌روزرسانی معتبر نیست.');
  const left=a.split('.').map(Number),right=b.split('.').map(Number);
  for(let i=0;i<3;i++)if(left[i]!==right[i])return left[i]!>right[i]!?1:-1;return 0;
}
export function inside(root:string,...parts:string[]){const target=resolve(root,...parts);if(!target.startsWith(resolve(root)+sep))throw Error('مسیر به‌روزرسانی خارج از محل نصب است.');return target;}
export function verifyEnvelope(envelope:unknown,trust:UpdateTrust):SignedUpdate{
  const value=envelope as {payload?:unknown;signature?:unknown};
  if(typeof value?.payload!=='string'||typeof value.signature!=='string'||value.payload.length>64000||value.signature.length>4000)throw Error('بستهٔ امضای به‌روزرسانی نامعتبر است.');
  const bytes=Buffer.from(value.payload,'base64');
  if(!verify('RSA-SHA256',bytes,trust.publicKey,Buffer.from(value.signature,'base64')))throw Error('امضای به‌روزرسانی تأیید نشد؛ چیزی نصب نشد.');
  const payload=JSON.parse(bytes.toString('utf8')) as SignedUpdate;
  if(payload.format!=='lead-radar-release-v1'||compareVersions(payload.version,'0.0.0')<=0||!new RegExp('^'+payload.version.replaceAll('.','\\.')+'-\\d{14}$').test(payload.buildId)||!Number.isSafeInteger(payload.bytes)||payload.bytes<1||payload.bytes>150_000_000||!/^[a-f0-9]{64}$/.test(payload.sha256))throw Error('مشخصات نسخهٔ امضاشده نامعتبر است.');
  if(payload.url!==`https://github.com/${trust.repository}/releases/download/v${payload.version}/LeadRadar-payload-${payload.version}.zip`)throw Error('منبع بسته با مخزن انتشار مجاز تطابق ندارد.');
  if(payload.encryptedUrl!==undefined){
    const expectedEnc=`https://github.com/${trust.repository}/releases/download/v${payload.version}/LeadRadar-payload-enc-${payload.version}.bin`;
    if(payload.encryptedUrl!==expectedEnc||!Number.isSafeInteger(payload.encryptedBytes)||Number(payload.encryptedBytes)<1||Number(payload.encryptedBytes)>160_000_000||typeof payload.encryptedSha256!=='string'||!/^[a-f0-9]{64}$/.test(payload.encryptedSha256)||typeof payload.releaseKeyWrapped!=='string'||payload.releaseKeyWrapped.length<20){
      throw Error('مشخصات بستهٔ رمزنگاری‌شدهٔ نسخه نامعتبر است.');
    }
  }
  if(payload.revokedIds!==undefined&&!Array.isArray(payload.revokedIds))throw Error('فهرست ابطال نسخه معتبر نیست.');
  return payload;
}
export function verifyDownload(bytes:Buffer,release:SignedUpdate){if(bytes.length!==release.bytes||createHash('sha256').update(bytes).digest('hex')!==release.sha256)throw Error('فایل دانلودشده ناقص یا دست‌کاری شده است؛ نصب انجام نشد.');}
export function verifyEncryptedDownload(bytes:Buffer,release:SignedUpdate){
  if(!release.encryptedBytes||!release.encryptedSha256)throw Error('اطلاعات بستهٔ رمزنگاری‌شده ناقص است.');
  if(bytes.length!==release.encryptedBytes||createHash('sha256').update(bytes).digest('hex')!==release.encryptedSha256)throw Error('فایل رمزنگاری‌شده ناقص یا دست‌کاری شده است.');
}
export function allowedRedirect(url:string,repository:string,initial=false){
  const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash)throw Error('نشانی دانلود امن نیست.');
  if(u.hostname==='github.com'&&u.pathname.startsWith('/'+repository+'/releases/'))return;
  if(!initial&&['release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(u.hostname))return;
  throw Error('دانلود به میزبان غیرمجاز هدایت شد.');
}
