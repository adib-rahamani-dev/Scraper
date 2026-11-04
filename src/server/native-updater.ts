import {resolve,join} from 'node:path';
import {readFileSync} from 'node:fs';
import {currentApp,installedStatus,latestRelease,stageUpdate,finishUpdate,recoverUpdate} from './native-update-core.js';
const root=resolve(process.env.LEAD_RADAR_INSTALL_ROOT||'');
async function command(value:any){
  if(value?.command==='status')return installedStatus(root);
  if(value?.command==='recover'&&value.confirmed===true)return recoverUpdate(root);
  if(value?.command==='connect'){
    const state=await installedStatus(root);if(!state.ready)throw Error('برنامهٔ نصب‌شده هنوز آماده نیست.');
    const status=await fetch('http://127.0.0.1:4300/api/data/status',{signal:AbortSignal.timeout(3000)});const data=await status.json() as {active:number};if(!status.ok||data.active)throw Error('برای اتصال اولیه، اجراهای تمام‌نشده را در پنل تمام یا لغو کن.');
    const response=await fetch('http://127.0.0.1:4300/api/extension-token',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({confirm:true}),signal:AbortSignal.timeout(3000)});if(!response.ok)throw Error('ساخت اتصال محلی ممکن نشد.');return response.json();
  }
  if(value?.command==='check'){const next=await latestRelease(root);return {...await installedStatus(root),available:next.available,version:next.release.version};}
  if(value?.command==='apply'&&value.confirmed===true&&typeof value.version==='string')return stageUpdate(root,value.version);
  throw Error('فرمان به‌روزرسانی معتبر نیست.');
}
async function main(){
  if(!process.env.LEAD_RADAR_INSTALL_ROOT)throw Error('Update host is not installed.');
  currentApp(root);
  if(process.argv[2]==='--finish'){await finishUpdate(root);return;}
  const chunks:Buffer[]=[];let size=0,total:number|null=null;
  for await(const raw of process.stdin){const chunk=Buffer.from(raw);chunks.push(chunk);size+=chunk.length;if(size>4100)throw Error('Native message is too large.');const buffer=Buffer.concat(chunks);if(size>=4&&total===null){total=buffer.readUInt32LE(0);if(total<2||total>4096)throw Error('Native message size is invalid.');}if(total!==null&&size>=total+4){const result=await command(JSON.parse(buffer.subarray(4,total+4).toString('utf8')));reply({result});return;}}
  throw Error('Native message was incomplete.');
}
function reply(value:unknown){const bytes=Buffer.from(JSON.stringify(value));const header=Buffer.alloc(4);header.writeUInt32LE(bytes.length);process.stdout.write(Buffer.concat([header,bytes]));}
main().catch(error=>{if(process.argv[2]!=='--finish')reply({error:error instanceof Error?error.message:'به‌روزرسانی انجام نشد.'});process.exitCode=1;});
