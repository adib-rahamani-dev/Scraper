import {cpSync,copyFileSync,readFileSync,writeFileSync,mkdirSync,existsSync,watch} from 'node:fs';
import {resolve,join,sep} from 'node:path';
import {createHash,sign} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {signingKeyPath} from './prepare-update-publisher.mjs';
const workspace=resolve(import.meta.dirname,'..'),release=resolve(process.argv[2]||'');
assert.ok(release.startsWith(join(workspace,'artifacts/windows')+sep));
const report=JSON.parse(readFileSync(join(release,'package-report.json'),'utf8')),payload=join(release,'payload');
const root=join(release,'native-update-test-'+Date.now());mkdirSync(join(root,'apps'),{recursive:true});
process.env.LEAD_RADAR_ISOLATED_UPDATE_TEST='1';process.env.LEAD_RADAR_INSTALL_ROOT=root;process.env.NODE_NO_WARNINGS='1';
const core=await import('../dist/server/src/server/native-update-core.js');
for(const port of [44300,44311,44302,44313])assert.equal(await core.health(port),null,'An isolated test port is busy');
const oldBuild='3.2.9-20261020000000',old=join(root,'apps',oldBuild);cpSync(payload,old,{recursive:true});
const oldMeta=JSON.parse(readFileSync(join(old,'BUILD.json'),'utf8'));Object.assign(oldMeta,{version:'3.2.9',buildId:oldBuild});writeFileSync(join(old,'BUILD.json'),JSON.stringify(oldMeta));writeFileSync(join(old,'runtime-id.txt'),oldBuild);writeFileSync(join(root,'current-app.txt'),oldBuild);writeFileSync(join(root,'.update-test-root'),'isolated');
cpSync(join(old,'extension'),join(root,'extension'),{recursive:true});copyFileSync(join(old,'LeadRadar.exe'),join(root,'LeadRadar.exe'));copyFileSync(join(old,'NativeHost.exe'),join(root,'NativeHost.exe'));
mkdirSync(join(root,'data'));const db=new DatabaseSync(join(root,'data/lead-radar.db'));db.exec("CREATE TABLE update_sentinel(value TEXT); INSERT INTO update_sentinel VALUES('keep-test-data')");db.close();
const trust=JSON.parse(readFileSync(join(payload,'update-public.json'),'utf8')),zip=readFileSync(join(release,'payload.zip'));
const metadata={format:'lead-radar-release-v1',version:oldMeta.extensionVersion,buildId:report.buildId,url:`https://github.com/${trust.repository}/releases/download/v${oldMeta.extensionVersion}/LeadRadar-payload-${oldMeta.extensionVersion}.zip`,bytes:zip.length,sha256:createHash('sha256').update(zip).digest('hex')};
const raw=Buffer.from(JSON.stringify(metadata)),envelope=JSON.stringify({payload:raw.toString('base64'),signature:sign('RSA-SHA256',raw,readFileSync(signingKeyPath)).toString('base64')});
const rollback=process.argv.includes('--rollback');let injected=false;
const watcher=rollback?watch(join(root,'apps'),()=>{const executable=join(root,'apps',report.buildId,'LeadRadar.exe');if(!injected&&existsSync(executable)){writeFileSync(executable,'deliberate isolated launch-failure fixture');injected=true;}}):null;
let launcherPid;
try{
  const staged=await core.stageUpdate(root,metadata.version,async(_app,url,path)=>{writeFileSync(path,url.endsWith('/update.json')?envelope:zip);});assert.equal(staged.applying,true);
  const expectedBuild=rollback?oldBuild:report.buildId;
  for(let i=0;i<200;i++){const status=await core.installedStatus(root);if(status.state?.status==='failed'&&!rollback)throw Error(status.state.message);if(status.ready&&status.installedBuild===expectedBuild&&(rollback?status.state?.status==='failed':true))break;await new Promise(r=>setTimeout(r,250));}
  const state=await core.installedStatus(root);assert.equal(state.ready,true);assert.equal(state.installedBuild,expectedBuild);if(rollback){assert.equal(injected,true);assert.equal(state.state.status,'failed');}launcherPid=JSON.parse(readFileSync(join(root,'desktop-control.json'),'utf8')).pid;
  assert.equal(readFileSync(join(root,'extension/build-info.json'),'utf8'),readFileSync(join(payload,'extension/build-info.json'),'utf8'));
  const check=new DatabaseSync(join(root,'data/lead-radar.db'),{readOnly:true});assert.equal(check.prepare('SELECT value FROM update_sentinel').get().value,'keep-test-data');check.close();
  const plan=JSON.parse(readFileSync(join(root,'update-plan.json'),'utf8'));const snapshot=new DatabaseSync(join(root,'updates',plan.transaction,'backup/data/lead-radar.db'),{readOnly:true});assert.equal(snapshot.prepare('SELECT value FROM update_sentinel').get().value,'keep-test-data');snapshot.close();
  const message=Buffer.from(JSON.stringify({command:'status'})),header=Buffer.alloc(4);header.writeUInt32LE(message.length);
  const response=execFileSync(join(root,'NativeHost.exe'),['chrome-extension://'+trust.extensionId+'/'],{input:Buffer.concat([header,message]),windowsHide:true,env:{...process.env},timeout:15000});
  assert.equal(response.readUInt32LE(0),response.length-4);const native=JSON.parse(response.subarray(4).toString('utf8'));assert.equal(native.result.ready,true);assert.ok(!JSON.stringify(native).includes('token'));
  let rejected=false;try{execFileSync(join(root,'NativeHost.exe'),['chrome-extension://'+ 'a'.repeat(32)+'/'],{input:Buffer.concat([header,message]),windowsHide:true,timeout:5000,stdio:['pipe','pipe','pipe']});}catch(error){rejected=error.status===3;}assert.equal(rejected,true);
  const reportName=rollback?'native-update-rollback-verification.txt':'native-update-verification.txt';writeFileSync(join(release,reportName),rollback?'PASS: deliberate new-launcher failure caused rollback to the prior app, extension and SQLite snapshot; previous local app became healthy again. No real browser or registry used.\n':'PASS: signed full-payload update, isolated launcher restart, stable extension replacement, consistent SQLite snapshot and preserved sentinel, real native framed IPC and rejected foreign extension origin. No real browser or registry used.\n');console.log(readFileSync(join(release,reportName),'utf8'));
}finally{
  watcher?.close();
  const controlPath=join(root,'desktop-control.json');for(let i=0;i<50&&!existsSync(controlPath);i++)await new Promise(r=>setTimeout(r,100));if(existsSync(controlPath)){const control=JSON.parse(readFileSync(controlPath,'utf8'));for(const port of [44300,44311])await fetch(`http://127.0.0.1:${port}/api/desktop/update-prepare`,{method:'POST',headers:{'x-desktop-token':control.token}}).catch(()=>{});await fetch('http://127.0.0.1:44300/api/desktop/update-commit',{method:'POST',headers:{'x-desktop-token':control.token}}).catch(()=>{});}
  for(let i=0;i<100;i++){if(!(await core.health(44300))&&!(await core.health(44311)))break;await new Promise(r=>setTimeout(r,100));}
}
