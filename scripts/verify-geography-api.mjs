import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const workspace=resolve(import.meta.dirname,'..'),base='http://127.0.0.1:44325';
if(await fetch(base+'/api/health').then(()=>true,()=>false))throw Error('Isolated verification port is occupied.');
const root=mkdtempSync(join(tmpdir(),'radar-geography-')),control=randomUUID();
const child=spawn(process.execPath,['dist/server/src/server/index.js'],{cwd:workspace,windowsHide:true,stdio:'pipe',env:{...process.env,PORT:'44325',DATABASE_PATH:join(root,'fixture.db'),APP_PASSWORD_SHA256:'',APP_SESSION_SECRET:'',LEAD_RADAR_RUNTIME_ID:'geography-fixture',LEAD_RADAR_UPDATE_BOOT:'',LEAD_RADAR_CONTROL_TOKEN:control,LEAD_RADAR_UPDATE_SIGNAL:''}});
let output='';child.stdout.on('data',data=>{output+=data;});child.stderr.on('data',data=>{output+=data;});
try {
  let healthy=false;for(let attempt=0;attempt<80;attempt++){healthy=await fetch(base+'/api/health').then(response=>response.ok,()=>false);if(healthy)break;await new Promise(resolve=>setTimeout(resolve,100));}
  assert.ok(healthy,'Isolated API did not start: '+output);
  const runtime = await fetch(base+'/api/runtime').then(response=>response.json());
  assert.equal(runtime.version, '3.6.0');
  const token=await fetch(base+'/api/extension-token',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({confirm:true})}).then(response=>response.json());
  assert.ok(token.token,'No fixture extension token');
  const headers={'content-type':'application/json',authorization:'Bearer '+token.token};
  assert.equal((await fetch(base+'/api/extension/locations')).status,401);
  const locations=await fetch(base+'/api/extension/locations',{headers}).then(response=>response.json());
  assert.equal(locations.provinces.length,31);assert.equal(locations.cities.length,1119);
  const osku=locations.cities.find(city=>city.name==='اسکو');assert.ok(osku);
  const plan=await fetch(base+'/api/extension/search-plan',{method:'POST',headers,body:JSON.stringify({source:'divar',city:'city:'+osku.id,topic:'کیف',district:'مرکزی'})}).then(response=>response.json());
  assert.equal(plan.filters.cityName,'اسکو');assert.equal(plan.filters.selectCity,true);assert.equal(plan.filters.district,'مرکزی');
  for(const city of ['wrong-city','city:999999'])assert.equal((await fetch(base+'/api/extension/search-plan',{method:'POST',headers,body:JSON.stringify({source:'divar',city,topic:'کیف'})})).status,400);
  const rejected=await fetch(base+'/api/extension/search-plan',{method:'POST',headers,body:JSON.stringify({source:'sheypoor',city:'city:'+osku.id,topic:'کیف'})});assert.equal(rejected.status,400);
  assert.match((await rejected.json()).error,/لینک/);
  console.log('PASS: actual isolated API + SQLite token authorization + 31/1119 location catalogue + search plans + invalid scopes, no user database or live browser used.');
} finally {
  await fetch(base+'/api/desktop/shutdown',{method:'POST',headers:{'x-desktop-token':control}}).catch(()=>{});
  if(child.exitCode===null)await Promise.race([new Promise(resolve=>child.once('exit',resolve)),new Promise(resolve=>setTimeout(resolve,2000))]);
  if(child.exitCode===null)child.kill();
}
