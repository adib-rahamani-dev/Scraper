import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync,mkdirSync,renameSync,copyFileSync,cpSync,openSync,closeSync,unlinkSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {DatabaseSync,backup as sqliteBackup} from 'node:sqlite';
import {retryFileOperation} from '../shared/windows-file-operation.js';
import {compareVersions,inside,verifyEnvelope,verifyDownload,type UpdateTrust,type SignedUpdate} from '../shared/update-security.js';
const execute=promisify(execFile);
const mainPort=process.env.LEAD_RADAR_ISOLATED_UPDATE_TEST==='1'?44300:4300,companionPort=process.env.LEAD_RADAR_ISOLATED_UPDATE_TEST==='1'?44311:4311;
const delay=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
export const json=(path:string)=>JSON.parse(readFileSync(path,'utf8'));
export function currentApp(root:string){const build=readFileSync(join(root,'current-app.txt'),'utf8').trim();if(!/^\d+\.\d+\.\d+-\d{14}$/.test(build))throw Error('محل نصب معتبر نیست.');return inside(root,'apps',build);}
export function atomicJson(path:string,value:unknown){const temp=path+'.'+randomUUID()+'.tmp';writeFileSync(temp,JSON.stringify(value));renameSync(temp,path);}
function running(pid:number){try{process.kill(pid,0);return true;}catch{return false;}}
export async function health(port:number):Promise<{runtimeId?:string}|null>{try{const response=await fetch(`http://127.0.0.1:${port}/api/health`,{signal:AbortSignal.timeout(1200)});return response.ok?await response.json() as {runtimeId?:string}:null;}catch{return null;}}
async function localCommand(port:number,command:string,token:string){
  const response=await fetch(`http://127.0.0.1:${port}/api/desktop/${command}`,{method:'POST',headers:{'x-desktop-token':token},signal:AbortSignal.timeout(5000)});
  const result=await response.json() as {error?:string};if(!response.ok)throw Error(result.error||'همراه محلی برای آپدیت آماده نیست.');return result;
}
export async function installedStatus(root:string){
  const build=json(join(currentApp(root),'BUILD.json')),state=existsSync(join(root,'update-result.json'))?json(join(root,'update-result.json')):null;
  const service=await health(mainPort),companion=await health(companionPort),controlPath=join(root,'desktop-control.json');
  const control=existsSync(controlPath)?json(controlPath):null;
  const healthy=service?.runtimeId===build.buildId&&companion?.runtimeId===build.buildId&&control?.runtimeId===build.buildId&&running(control.pid);
  const lock=join(root,'update.lock'),busy=existsSync(lock)&&running(Number(json(lock).pid));
  return {installedVersion:build.version,installedBuild:build.buildId,healthy,ready:healthy&&state?.status!=='applying',busy,state:state?{status:state.status,message:state.message,version:state.version}:null};
}
async function download(app:string,url:string,path:string,max:number){
  await execute(join(app,'FetchUpdate.exe'),[url,path,String(max)],{windowsHide:true,timeout:300000,maxBuffer:10000});
}
export async function latestRelease(root:string,fetchFile=download){
  const app=currentApp(root),trust=json(join(app,'update-public.json')) as UpdateTrust;
  const cache=inside(root,'updates');mkdirSync(cache,{recursive:true});const envelopePath=inside(cache,'manifest-'+randomUUID()+'.json');
  try{await fetchFile(app,`https://github.com/${trust.repository}/releases/latest/download/update.json`,envelopePath,20000);}
  catch{throw Error('نسخهٔ منتشرشده دریافت نشد؛ اتصال اینترنت یا منبع انتشار را بررسی کن. چیزی تغییر نکرد.');}
  const envelope=json(envelopePath),release=verifyEnvelope(envelope,trust),installed=json(join(app,'BUILD.json'));
  return {release,envelope,trust,available:compareVersions(release.version,installed.version)>0};
}
function offlineIdle(root:string){
  for(const [name,tables] of [['lead-radar.db',['runs','captured_ads_runs']],['companion.db',['saved_ads_runs']]] as const){
    const path=inside(root,'data',name);if(!existsSync(path))continue;
    const db=new DatabaseSync(path,{readOnly:true});try{for(const table of tables){if(!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table))continue;const row=db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE status IN ('running','queued','paused')`).get() as {n:number};if(row.n)throw Error('بانک محلی صفِ تمام‌نشده دارد؛ ابتدا در پنل آن را تمام یا لغو کن.');}}finally{db.close();}
  }
}
async function prepareServices(root:string){
  const statusPath=join(root,'desktop-control.json'),main=await health(mainPort),companion=await health(companionPort);
  if(!main&&!companion){offlineIdle(root);return null;}
  if(!existsSync(statusPath))throw Error('سرویس فعلی متعلق به نصب به‌روزرسان نیست؛ نسخهٔ توسعه یا قدیمی را ببند.');
  const control=json(statusPath);
  if(!main||!companion||main.runtimeId!==control.runtimeId||companion.runtimeId!==control.runtimeId||!running(control.pid))throw Error('سرویس‌ها متعلق به همین نصب نیستند؛ آپدیت بدون تغییر متوقف شد.');
  try{await localCommand(mainPort,'update-prepare',control.token);await localCommand(companionPort,'update-prepare',control.token);return control;}
  catch(error){await Promise.allSettled([mainPort,companionPort].map(port=>localCommand(port,'update-unlock',control.token)));throw error;}
}
export function validatePayload(app:string,release:SignedUpdate,trust:UpdateTrust){
  const build=json(join(app,'BUILD.json')),manifest=json(join(app,'extension/manifest.json'));
  if(build.buildId!==release.buildId||build.version!==release.version||manifest.version!==release.version||manifest.key!==trust.manifestKey||JSON.stringify(json(join(app,'update-public.json')))!==JSON.stringify(trust))throw Error('نسخه یا هویت افزونه با بستهٔ امضاشده تطابق ندارد.');
  for(const name of ['LeadRadar.exe','ExtractUpdate.exe','FetchUpdate.exe','runtime/node.exe','server/src/server/index.js','server/src/companion/server.js','server/src/server/native-updater.js','dist/web/index.html'])if(!existsSync(join(app,name)))throw Error('بستهٔ به‌روزرسانی کامل نیست.');
}
export async function smokeRuntime(app:string,work:string){
  if(await health(44302)||await health(44313))throw Error('پورت تست به‌روزرسانی مشغول است؛ بعداً دوباره تلاش کن.');
  mkdirSync(work,{recursive:true});const build=json(join(app,'BUILD.json')),token=randomUUID();
  const children=['server/src/server/index.js','server/src/companion/server.js'].map(entry=>spawn(join(app,'runtime/node.exe'),[join(app,entry)],{cwd:app,windowsHide:true,stdio:'ignore',env:{...process.env,PORT:'44302',COMPANION_PORT:'44313',COMPANION_URL:'http://127.0.0.1:44313',DATABASE_PATH:join(work,'main.db'),COMPANION_DATABASE_PATH:join(work,'companion.db'),BROWSER_PROFILE_PATH:join(work,'profiles'),LEAD_RADAR_RUNTIME_ID:build.buildId,LEAD_RADAR_CONTROL_TOKEN:token,LEAD_RADAR_UPDATE_SIGNAL:'',APP_PASSWORD_SHA256:'',APP_SESSION_SECRET:'',NODE_NO_WARNINGS:'1'}}));
  const closed=children.map(child=>new Promise<void>(resolve=>{child.once('close',()=>resolve());child.once('error',()=>resolve());}));
  try{
    let ready=false;
    for(let i=0;i<60;i++){const a=await health(44302),b=await health(44313);if(a?.runtimeId===build.buildId&&b?.runtimeId===build.buildId){ready=true;break;}if(children.some(p=>p.exitCode!==null))break;await delay(200);}
    if(!ready)throw Error('نسخهٔ جدید تست اجرای محلی را پاس نکرد؛ نسخهٔ فعلی تغییر نکرد.');
    const response=await fetch('http://127.0.0.1:44302/');if(!response.ok||!(await response.text()).includes('<html'))throw Error('پنل نسخهٔ جدید آماده نشد.');
  }finally{
    await Promise.allSettled([44302,44313].map(port=>localCommand(port,'shutdown',token)));
    for(const [index,child] of children.entries()){
      await Promise.race([closed[index]!,delay(2000)]);
      if(child.exitCode===null&&child.signalCode===null){child.kill();await Promise.race([closed[index]!,delay(2000)]);}
      if(child.exitCode===null&&child.signalCode===null)throw Error('فرایند تست نسخهٔ جدید هنوز بسته نشده؛ فایل‌های نسخهٔ فعلی تغییر نکردند.');
    }
  }
}
export async function stageUpdate(root:string,expectedVersion:string,fetchFile=download){
  const next=await latestRelease(root,fetchFile);if(!next.available)return {applying:false,upToDate:true,version:next.release.version};
  if(next.release.version!==expectedVersion)throw Error('نسخهٔ انتشار تغییر کرد؛ دوباره بررسی کن.');
  const lock=inside(root,'update.lock');let descriptor:number;
  try{descriptor=openSync(lock,'wx');}catch{throw Error('یک به‌روزرسانی قبلی آماده یا در جریان است؛ وضعیت به‌روزرسان را بررسی کن.');}
  writeFileSync(descriptor,JSON.stringify({pid:process.pid}));
  let preparedControl:any=null;
  try{
    const old=currentApp(root),transaction=inside(root,'updates',randomUUID());mkdirSync(transaction,{recursive:true});
    writeFileSync(join(transaction,'update.json'),JSON.stringify(next.envelope));
    const zip=join(transaction,'payload.zip');await fetchFile(old,next.release.url,zip,next.release.bytes);verifyDownload(readFileSync(zip),next.release);
    const staged=inside(transaction,'app-next');await execute(join(old,'ExtractUpdate.exe'),[zip,staged],{windowsHide:true,timeout:120000});validatePayload(staged,next.release,next.trust);
    await smokeRuntime(staged,join(transaction,'smoke-data'));
    const app=inside(inside(root,'apps'),next.release.buildId);if(existsSync(app))await retryFileOperation(()=>renameSync(app,inside(transaction,'preexisting-app')));await retryFileOperation(()=>renameSync(staged,app));
    const control=await prepareServices(root);preparedControl=control;
    const plan={transaction:transaction.split(/[\\/]/).at(-1),oldBuild:old.split(/[\\/]/).at(-1),newBuild:next.release.buildId,version:next.release.version,control};
    atomicJson(join(root,'update-plan.json'),plan);atomicJson(join(root,'update-result.json'),{status:'applying',version:plan.version,message:'نسخهٔ جدید تأیید شد؛ در حال راه‌اندازی مجدد.'});
    const child=spawn(process.execPath,[join(old,'server/src/server/native-updater.js'),'--finish'],{cwd:old,windowsHide:true,detached:true,stdio:'ignore',env:{...process.env,LEAD_RADAR_INSTALL_ROOT:root,NODE_NO_WARNINGS:'1'}});await once(child,'spawn');writeFileSync(lock,JSON.stringify({pid:child.pid}));child.unref();
    return {applying:true,version:plan.version};
  }catch(error){if(preparedControl)await Promise.allSettled([mainPort,companionPort].map(port=>localCommand(port,'update-unlock',preparedControl.token)));closeSync(descriptor);unlinkSync(lock);throw error;}
  finally{try{closeSync(descriptor);}catch{}}
}
async function waitForExit(pid:number){for(let i=0;i<150;i++){if(!running(pid))return;await delay(200);}throw Error('نسخهٔ قبلی بسته نشد؛ هیچ پردازش نامرتبطی متوقف نشد.');}
async function startLauncher(root:string,updating=false){const child=spawn(join(root,'LeadRadar.exe'),[],{cwd:root,detached:true,windowsHide:true,stdio:'ignore',env:{...process.env,LEAD_RADAR_UPDATE_BOOT:updating?'1':'0'}});await once(child,'spawn');child.unref();}
async function waitReady(root:string,buildId:string){for(let i=0;i<80;i++){const path=join(root,'desktop-control.json'),control=existsSync(path)?json(path):null;if(control?.runtimeId===buildId&&running(control.pid)&&(await health(mainPort))?.runtimeId===buildId&&(await health(companionPort))?.runtimeId===buildId)return;await delay(250);}throw Error('نسخهٔ جدید آماده نشد؛ بازگشت به نسخهٔ قبلی لازم شد.');}
export async function finishUpdate(root:string){
  const plan=json(join(root,'update-plan.json')),transaction=inside(root,'updates',plan.transaction),old=inside(root,'apps',plan.oldBuild),app=inside(root,'apps',plan.newBuild),backup=inside(transaction,'backup');
  const trust=json(join(old,'update-public.json')),release=verifyEnvelope(json(join(transaction,'update.json')),trust);if(release.buildId!==plan.newBuild)throw Error('برنامهٔ نصب با امضای نسخه تطابق ندارد.');verifyDownload(readFileSync(join(transaction,'payload.zip')),release);validatePayload(app,release,trust);
  let switched=false;
  try{
    if(plan.control){await localCommand(mainPort,'update-commit',plan.control.token);await waitForExit(plan.control.pid);}else offlineIdle(root);
    if(await health(mainPort)||await health(companionPort))throw Error('پورت محلی هنوز در حال استفاده است؛ تعویض انجام نشد.');
    mkdirSync(join(backup,'data'),{recursive:true});copyFileSync(join(root,'LeadRadar.exe'),join(backup,'LeadRadar.exe'));
    for(const name of ['lead-radar.db','companion.db']){const path=join(root,'data',name);if(existsSync(path)){const db=new DatabaseSync(path,{readOnly:true});try{await sqliteBackup(db,join(backup,'data',name));}finally{db.close();}}}
    cpSync(join(app,'extension'),join(transaction,'extension-next'),{recursive:true});
    renameSync(join(root,'extension'),join(backup,'extension'));switched=true;renameSync(join(transaction,'extension-next'),join(root,'extension'));
    copyFileSync(join(app,'LeadRadar.exe'),join(root,'LeadRadar.exe'));
    const pointer=join(root,'current-app.txt'),temp=pointer+'.new';writeFileSync(temp,plan.newBuild);renameSync(temp,pointer);
    await startLauncher(root,true);await waitReady(root,plan.newBuild);
    const updatedControl=json(join(root,'desktop-control.json'));await Promise.all([mainPort,companionPort].map(port=>localCommand(port,'update-unlock',updatedControl.token)));
    atomicJson(join(root,'update-result.json'),{status:'completed',version:plan.version,message:'برنامه و فایل‌های افزونه به‌روز شدند.'});
  }catch(error){
    if(switched){
      const control=existsSync(join(root,'desktop-control.json'))?json(join(root,'desktop-control.json')):null;
      if(control?.runtimeId===plan.newBuild&&running(control.pid)){await Promise.allSettled([mainPort,companionPort].map(port=>localCommand(port,'update-prepare',control.token)));await localCommand(mainPort,'update-commit',control.token).catch(()=>{});await waitForExit(control.pid);}
      if(existsSync(join(root,'extension')))renameSync(join(root,'extension'),join(transaction,'failed-extension-'+randomUUID()));renameSync(join(backup,'extension'),join(root,'extension'));copyFileSync(join(backup,'LeadRadar.exe'),join(root,'LeadRadar.exe'));writeFileSync(join(root,'current-app.txt'),plan.oldBuild);
      const failedData=inside(transaction,'failed-data');mkdirSync(failedData,{recursive:true});
      for(const name of ['lead-radar.db','companion.db'])if(existsSync(join(backup,'data',name))){for(const suffix of ['','-wal','-shm']){const path=join(root,'data',name+suffix);if(existsSync(path))renameSync(path,join(failedData,name+suffix));}copyFileSync(join(backup,'data',name),join(root,'data',name));}
    }
    if(!(await health(mainPort)))await startLauncher(root);
    atomicJson(join(root,'update-result.json'),{status:'failed',version:plan.version,message:error instanceof Error?error.message:'به‌روزرسانی کامل نشد.'});
    if(plan.control)await Promise.allSettled([mainPort,companionPort].map(port=>localCommand(port,'update-unlock',plan.control.token)));
  }finally{if(existsSync(join(root,'update.lock')))unlinkSync(join(root,'update.lock'));}
}
export async function recoverUpdate(root:string){
  const state=await installedStatus(root);if(state.busy)throw Error('به‌روزرسان هنوز در حال کار است.');
  const planPath=join(root,'update-plan.json');
  if(existsSync(planPath)){
    const plan=json(planPath);if(!/^\d+\.\d+\.\d+-\d{14}$/.test(plan.oldBuild)||!/^\d+\.\d+\.\d+-\d{14}$/.test(plan.newBuild)||!/^[a-f0-9-]{36}$/.test(plan.transaction))throw Error('طرح بازیابی معتبر نیست.');
    if(state.installedBuild===plan.newBuild&&state.healthy){atomicJson(join(root,'update-result.json'),{status:'completed',version:plan.version,message:'به‌روزرسانی تأیید شد.'});}
    else{
      const transaction=inside(root,'updates',plan.transaction),backup=inside(transaction,'backup'),old=inside(root,'apps',plan.oldBuild);
      const release=verifyEnvelope(json(join(transaction,'update.json')),json(join(old,'update-public.json')));if(release.buildId!==plan.newBuild)throw Error('امضای طرح بازیابی تطابق ندارد.');
      if(state.installedBuild!==plan.oldBuild&&(await health(mainPort)))throw Error('نسخهٔ ناتمام هنوز باز است؛ ابتدا برنامه را از کنار ساعت ببند.');
      if(existsSync(join(backup,'extension'))){if(existsSync(join(root,'extension')))renameSync(join(root,'extension'),inside(transaction,'interrupted-extension-'+randomUUID()));renameSync(join(backup,'extension'),join(root,'extension'));}
      if(existsSync(join(backup,'LeadRadar.exe')))copyFileSync(join(backup,'LeadRadar.exe'),join(root,'LeadRadar.exe'));
      writeFileSync(join(root,'current-app.txt'),plan.oldBuild);if(!(await health(mainPort)))await startLauncher(root);
      atomicJson(join(root,'update-result.json'),{status:'failed',version:plan.version,message:'آپدیت نیمه‌تمام بازیابی شد؛ نسخهٔ قبلی و بانک داده محفوظ‌اند.'});
    }
  }
  const lock=join(root,'update.lock');if(existsSync(lock))renameSync(lock,lock+'.recovered-'+randomUUID());
  const path=join(root,'desktop-control.json');if(existsSync(path)){const control=json(path);await Promise.allSettled([mainPort,companionPort].map(port=>localCommand(port,'update-unlock',control.token)));}
  return installedStatus(root);
}
