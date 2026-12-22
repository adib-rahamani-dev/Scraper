import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync,mkdirSync,renameSync,copyFileSync,cpSync,openSync,closeSync,unlinkSync,readdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {DatabaseSync,backup as sqliteBackup} from 'node:sqlite';
import {retryFileOperation} from '../shared/windows-file-operation.js';
import {compareVersions,inside,verifyEnvelope,verifyDownload,verifyEncryptedDownload,type UpdateTrust,type SignedUpdate} from '../shared/update-security.js';
import {decryptReleasePayload} from '../shared/license.js';
import {evaluateCurrentLicense,saveRevokedLicenseIds} from './license-guard.js';
const execute=promisify(execFile);
const mainPort=process.env.LEAD_RADAR_ISOLATED_UPDATE_TEST==='1'?44300:4300,companionPort=process.env.LEAD_RADAR_ISOLATED_UPDATE_TEST==='1'?44311:4311;
const delay=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
export const json=(path:string)=>JSON.parse(readFileSync(path,'utf8'));
const safeJsonOrNull=(path:string)=>{try{return existsSync(path)?JSON.parse(readFileSync(path,'utf8')):null;}catch{return null;}};
const atomicWriteText=(path:string,text:string)=>{const temp=path+'.'+randomUUID()+'.tmp';writeFileSync(temp,text);renameSync(temp,path);};
const sameTrust=(a:UpdateTrust,b:UpdateTrust)=>a?.format===b?.format&&a?.repository===b?.repository&&a?.publicKey===b?.publicKey&&a?.extensionId===b?.extensionId&&a?.manifestKey===b?.manifestKey;
export function currentApp(root:string){const build=readFileSync(join(root,'current-app.txt'),'utf8').trim();if(!/^\d+\.\d+\.\d+-\d{14}$/.test(build))throw Error('محل نصب معتبر نیست.');return inside(root,'apps',build);}
function pruneOldVersions(root:string,keepBuildId:string,keepPreviousBuildId?:string,keepTransaction?:string){
  try{
    const appsDir=inside(root,'apps');
    if(existsSync(appsDir)){
      for(const entry of readdirSync(appsDir,{withFileTypes:true})){
        if(entry.isDirectory()&&entry.name!==keepBuildId&&entry.name!==keepPreviousBuildId){
          try{rmSync(join(appsDir,entry.name),{recursive:true,force:true});}catch{}
        }
      }
    }
    const updatesDir=inside(root,'updates');
    if(existsSync(updatesDir)){
      for(const entry of readdirSync(updatesDir,{withFileTypes:true})){
        if(keepTransaction&&entry.name===keepTransaction)continue;
        try{rmSync(join(updatesDir,entry.name),{recursive:true,force:true});}catch{}
      }
    }
  }catch{}
}
export function atomicJson(path:string,value:unknown){const temp=path+'.'+randomUUID()+'.tmp';writeFileSync(temp,JSON.stringify(value));renameSync(temp,path);}
function running(pid:number){try{process.kill(pid,0);return true;}catch{return false;}}
export async function health(port:number):Promise<{runtimeId?:string}|null>{try{const response=await fetch(`http://127.0.0.1:${port}/api/health`,{signal:AbortSignal.timeout(1200)});return response.ok?await response.json() as {runtimeId?:string}:null;}catch{return null;}}
async function localCommand(port:number,command:string,token:string){
  const response=await fetch(`http://127.0.0.1:${port}/api/desktop/${command}`,{method:'POST',headers:{'x-desktop-token':token},signal:AbortSignal.timeout(5000)});
  const result=await response.json() as {error?:string};if(!response.ok)throw Error(result.error||'همراه محلی برای آپدیت آماده نیست.');return result;
}
export async function installedStatus(root:string){
  const build=json(join(currentApp(root),'BUILD.json')),state=safeJsonOrNull(join(root,'update-result.json'));
  const service=await health(mainPort),companion=await health(companionPort),controlPath=join(root,'desktop-control.json');
  const control=safeJsonOrNull(controlPath);
  const healthy=service?.runtimeId===build.buildId&&companion?.runtimeId===build.buildId&&control?.runtimeId===build.buildId&&running(control.pid);
  const lockData=safeJsonOrNull(join(root,'update.lock')),busy=Boolean(lockData&&running(Number(lockData.pid)));
  return {installedVersion:build.version,installedBuild:build.buildId,healthy,ready:healthy&&state?.status!=='applying',busy,state:state?{status:state.status,message:state.message,version:state.version}:null};
}
async function download(fetcherAppOrRoot:string,url:string,path:string,max:number){
  await execute(join(fetcherAppOrRoot,'FetchUpdate.exe'),[url,path,String(max)],{windowsHide:true,timeout:300000,maxBuffer:10000});
}
export async function latestRelease(root:string,fetchFile=download){
  const app=currentApp(root),trust=json(join(app,'update-public.json')) as UpdateTrust;
  const cache=inside(root,'updates');mkdirSync(cache,{recursive:true});const envelopePath=inside(cache,'manifest-'+randomUUID()+'.json');
  try{await fetchFile(app,`https://github.com/${trust.repository}/releases/latest/download/update.json`,envelopePath,64000);}
  catch{throw Error('نسخهٔ منتشرشده دریافت نشد؛ اتصال اینترنت یا منبع انتشار را بررسی کن. چیزی تغییر نکرد.');}
  const envelope=json(envelopePath),release=verifyEnvelope(envelope,trust),installed=json(join(app,'BUILD.json'));
  if(Array.isArray(release.revokedIds)){saveRevokedLicenseIds(release.revokedIds);}
  return {release,envelope,trust,available:compareVersions(release.version,installed.version)>0,changelog:release.changelog||''};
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
  if(build.buildId!==release.buildId||build.version!==release.version||manifest.version!==release.version||manifest.key!==trust.manifestKey||!sameTrust(json(join(app,'update-public.json')) as UpdateTrust,trust))throw Error('نسخه یا هویت افزونه با بستهٔ امضاشده تطابق ندارد.');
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

async function fetchVerifiedReleaseZip(fetcherDir:string,release:SignedUpdate,zipPath:string,fetchFile=download,trustOverride?:{licensePublicKey:string;format:'lead-radar-license-trust-v1'},tokenOverride?:string){
  const licenseEval=evaluateCurrentLicense({trustOverride,tokenOverride});
  if(release.encryptedUrl&&release.releaseKeyWrapped){
    if(!licenseEval.result.valid||!licenseEval.result.cmk){
      throw Error(licenseEval.snapshot.reason||'برای دریافت و رمزگشایی نسخهٔ جدید، لایسنس معتبر لازم است.');
    }
    const encPath=zipPath+'.enc';
    await fetchFile(fetcherDir,release.encryptedUrl,encPath,release.encryptedBytes||160_000_000);
    const encBytes=readFileSync(encPath);
    verifyEncryptedDownload(encBytes,release);
    const plainZip=decryptReleasePayload(encBytes,release.releaseKeyWrapped,licenseEval.result.cmk);
    verifyDownload(plainZip,release);
    writeFileSync(zipPath,plainZip);
    try{unlinkSync(encPath);}catch{}
    return;
  }
  await fetchFile(fetcherDir,release.url,zipPath,release.bytes);
  verifyDownload(readFileSync(zipPath),release);
}

export async function bootstrapStubInstall(root:string,licenseToken:string,fetchFile=download){
  const trust=json(join(root,'update-public.json')) as UpdateTrust;
  const licenseTrust=json(join(root,'license-public.json')) as {format:'lead-radar-license-trust-v1';licensePublicKey:string};
  const licenseEval=evaluateCurrentLicense({tokenOverride:licenseToken,trustOverride:licenseTrust,enforceOverride:true});
  if(!licenseEval.result.valid||!licenseEval.result.cmk){
    throw Error(licenseEval.snapshot.reason||'کد لایسنس نامعتبر است.');
  }
  const cache=inside(root,'updates');mkdirSync(cache,{recursive:true});
  const envelopePath=inside(cache,'bootstrap-manifest-'+randomUUID()+'.json');
  await fetchFile(root,`https://github.com/${trust.repository}/releases/latest/download/update.json`,envelopePath,64000);
  const envelope=json(envelopePath);
  const release=verifyEnvelope(envelope,trust);
  if(Array.isArray(release.revokedIds)){saveRevokedLicenseIds(release.revokedIds);}
  const recheck=evaluateCurrentLicense({tokenOverride:licenseToken,trustOverride:licenseTrust,enforceOverride:true});
  if(!recheck.result.valid){throw Error(recheck.snapshot.reason||'این لایسنس ابطال شده است.');}
  const transaction=inside(root,'updates','bootstrap-'+randomUUID());mkdirSync(transaction,{recursive:true});
  const zip=join(transaction,'payload.zip');
  await fetchVerifiedReleaseZip(root,release,zip,fetchFile,licenseTrust,licenseToken);
  const staged=inside(transaction,'app-next');
  await execute(join(root,'ExtractUpdate.exe'),[zip,staged],{windowsHide:true,timeout:120000});
  validatePayload(staged,release,trust);
  const app=inside(inside(root,'apps'),release.buildId);
  mkdirSync(inside(root,'apps'),{recursive:true});
  if(existsSync(app))await retryFileOperation(()=>renameSync(app,inside(transaction,'preexisting-app')));
  await retryFileOperation(()=>renameSync(staged,app));
  cpSync(join(app,'extension'),join(root,'extension'),{recursive:true,force:true});
  for(const bin of ['LeadRadar.exe','NativeHost.exe','ExtractUpdate.exe','FetchUpdate.exe']){
    if(!existsSync(join(app,bin)))continue;
    const targetBin=join(root,bin);
    try{copyFileSync(join(app,bin),targetBin);}catch(err){if(!existsSync(targetBin))throw err;}
  }
  atomicWriteText(join(root,'current-app.txt'),release.buildId);
  pruneOldVersions(root,release.buildId);
  atomicJson(join(root,'update-result.json'),{status:'completed',version:release.version,message:'نسخهٔ اصلی پس از تایید لایسنس دریافت و نصب شد.'});
  return {version:release.version,buildId:release.buildId};
}

export async function stageUpdate(root:string,expectedVersion:string,fetchFile=download){
  const next=await latestRelease(root,fetchFile);if(!next.available)return {applying:false,upToDate:true,version:next.release.version};
  if(next.release.version!==expectedVersion)throw Error('نسخهٔ انتشار تغییر کرد؛ دوباره بررسی کن.');
  const lock=inside(root,'update.lock');let descriptor:number;
  try{descriptor=openSync(lock,'wx');}catch{throw Error('یک به‌روزرسانی قبلی آماده یا در جریان است؛ وضعیت به‌روزرسان را بررسی کن.');}
  let lockOwned=true;
  let descriptorOpen=true;
  let preparedControl:any=null;
  let planWritten=false;
  try{
    writeFileSync(descriptor,JSON.stringify({pid:process.pid}));
    closeSync(descriptor);descriptorOpen=false;
    const old=currentApp(root),transaction=inside(root,'updates',randomUUID());mkdirSync(transaction,{recursive:true});
    writeFileSync(join(transaction,'update.json'),JSON.stringify(next.envelope));
    const zip=join(transaction,'payload.zip');
    await fetchVerifiedReleaseZip(old,next.release,zip,fetchFile);
    const staged=inside(transaction,'app-next');await execute(join(old,'ExtractUpdate.exe'),[zip,staged],{windowsHide:true,timeout:120000});validatePayload(staged,next.release,next.trust);
    await smokeRuntime(staged,join(transaction,'smoke-data'));
    const control=await prepareServices(root);preparedControl=control;
    const app=inside(inside(root,'apps'),next.release.buildId);if(existsSync(app))await retryFileOperation(()=>renameSync(app,inside(transaction,'preexisting-app')));await retryFileOperation(()=>renameSync(staged,app));
    const plan={transaction:transaction.split(/[\\/]/).at(-1),oldBuild:old.split(/[\\/]/).at(-1),newBuild:next.release.buildId,version:next.release.version,control};
    atomicJson(join(root,'update-plan.json'),plan);planWritten=true;
    atomicJson(join(root,'update-result.json'),{status:'applying',version:plan.version,message:'نسخهٔ جدید تأیید شد؛ در حال راه‌اندازی مجدد.'});
    const child=spawn(process.execPath,[join(old,'server/src/server/native-updater.js'),'--finish'],{cwd:old,windowsHide:true,detached:true,stdio:'ignore',env:{...process.env,LEAD_RADAR_INSTALL_ROOT:root,NODE_NO_WARNINGS:'1'}});await once(child,'spawn');
    if(child.pid)writeFileSync(lock,JSON.stringify({pid:child.pid}));
    child.unref();lockOwned=false;
    return {applying:true,version:plan.version};
  }catch(error){
    if(preparedControl)await Promise.allSettled([mainPort,companionPort].map(port=>localCommand(port,'update-unlock',preparedControl.token)));
    if(planWritten){try{unlinkSync(join(root,'update-plan.json'));}catch{}atomicJson(join(root,'update-result.json'),{status:'failed',version:expectedVersion,message:error instanceof Error?error.message:'شروع به‌روزرسانی ناموفق بود.'});}
    if(descriptorOpen){try{closeSync(descriptor);}catch{}}
    if(lockOwned){try{unlinkSync(lock);}catch{}}
    throw error;
  }
}
async function waitForExit(pid:number){for(let i=0;i<150;i++){if(!running(pid))return;await delay(200);}throw Error('نسخهٔ قبلی بسته نشد؛ هیچ پردازش نامرتبطی متوقف نشد.');}
async function startLauncher(root:string,updating=false){const child=spawn(join(root,'LeadRadar.exe'),[],{cwd:root,detached:true,windowsHide:true,stdio:'ignore',env:{...process.env,LEAD_RADAR_UPDATE_BOOT:updating?'1':'0'}});await once(child,'spawn');child.unref();}
async function waitReady(root:string,buildId:string){for(let i=0;i<80;i++){const path=join(root,'desktop-control.json'),control=safeJsonOrNull(path);if(control?.runtimeId===buildId&&running(control.pid)&&(await health(mainPort))?.runtimeId===buildId&&(await health(companionPort))?.runtimeId===buildId)return;await delay(250);}throw Error('نسخهٔ جدید آماده نشد؛ بازگشت به نسخهٔ قبلی لازم شد.');}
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
    if(existsSync(join(root,'extension')))await retryFileOperation(()=>renameSync(join(root,'extension'),join(backup,'extension')));
    switched=true;
    await retryFileOperation(()=>renameSync(join(transaction,'extension-next'),join(root,'extension')));
    for(const bin of ['LeadRadar.exe','NativeHost.exe','ExtractUpdate.exe','FetchUpdate.exe']){
      if(!existsSync(join(app,bin)))continue;
      try{await retryFileOperation(()=>copyFileSync(join(app,bin),join(root,bin)));}catch(err){if(bin==='LeadRadar.exe')throw err;}
    }
    atomicWriteText(join(root,'current-app.txt'),plan.newBuild);
    await startLauncher(root,true);await waitReady(root,plan.newBuild);
    const updatedControl=json(join(root,'desktop-control.json'));await Promise.all([mainPort,companionPort].map(port=>localCommand(port,'update-unlock',updatedControl.token)));
    // Keep previous build (N-1) in apps/ for safe manual rollback!
    pruneOldVersions(root,plan.newBuild,plan.oldBuild,plan.transaction);
    atomicJson(join(root,'update-result.json'),{status:'completed',version:plan.version,message:'برنامه و فایل‌های افزونه به‌روز شدند.'});
  }catch(error){
    if(switched){
      try{
        const control=safeJsonOrNull(join(root,'desktop-control.json'));
        if(control?.runtimeId===plan.newBuild&&running(control.pid)){await Promise.allSettled([mainPort,companionPort].map(port=>localCommand(port,'update-prepare',control.token)));await localCommand(mainPort,'update-commit',control.token).catch(()=>{});await waitForExit(control.pid).catch(()=>{});}
      }catch{}
      try{
        if(existsSync(join(root,'extension')))await retryFileOperation(()=>renameSync(join(root,'extension'),join(transaction,'failed-extension-'+randomUUID())));
        if(existsSync(join(backup,'extension')))await retryFileOperation(()=>renameSync(join(backup,'extension'),join(root,'extension')));
      }catch{}
      try{if(existsSync(join(backup,'LeadRadar.exe')))await retryFileOperation(()=>copyFileSync(join(backup,'LeadRadar.exe'),join(root,'LeadRadar.exe')));}catch{}
      try{atomicWriteText(join(root,'current-app.txt'),plan.oldBuild);}catch{}
      try{
        const failedData=inside(transaction,'failed-data');mkdirSync(failedData,{recursive:true});
        for(const name of ['lead-radar.db','companion.db'])if(existsSync(join(backup,'data',name))){for(const suffix of ['','-wal','-shm']){const path=join(root,'data',name+suffix);if(existsSync(path))await retryFileOperation(()=>renameSync(path,join(failedData,name+suffix)));}copyFileSync(join(backup,'data',name),join(root,'data',name));}
      }catch{}
    }
    try{if(!(await health(mainPort)))await startLauncher(root);}catch{}
    atomicJson(join(root,'update-result.json'),{status:'failed',version:plan.version,message:error instanceof Error?error.message:'به‌روزرسانی کامل نشد.'});
    const latestControl=safeJsonOrNull(join(root,'desktop-control.json'))||plan.control;
    if(latestControl?.token)await Promise.allSettled([mainPort,companionPort].map(port=>localCommand(port,'update-unlock',latestControl.token)));
  }finally{try{if(existsSync(join(root,'update.lock')))unlinkSync(join(root,'update.lock'));}catch{}}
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
      const failedData=inside(transaction,'recovered-data');mkdirSync(failedData,{recursive:true});
      for(const name of ['lead-radar.db','companion.db']){if(existsSync(join(backup,'data',name))){for(const suffix of ['','-wal','-shm']){const path=join(root,'data',name+suffix);if(existsSync(path))try{renameSync(path,join(failedData,name+suffix));}catch{}}try{copyFileSync(join(backup,'data',name),join(root,'data',name));}catch{}}}
      atomicWriteText(join(root,'current-app.txt'),plan.oldBuild);if(!(await health(mainPort)))await startLauncher(root);
      atomicJson(join(root,'update-result.json'),{status:'failed',version:plan.version,message:'آپدیت نیمه‌تمام بازیابی شد؛ نسخهٔ قبلی و بانک داده محفوظ‌اند.'});
    }
  }
  const lock=join(root,'update.lock');if(existsSync(lock))renameSync(lock,lock+'.recovered-'+randomUUID());
  const path=join(root,'desktop-control.json');if(existsSync(path)){const control=safeJsonOrNull(path);if(control?.token)await Promise.allSettled([mainPort,companionPort].map(port=>localCommand(port,'update-unlock',control.token)));}
  return installedStatus(root);
}
