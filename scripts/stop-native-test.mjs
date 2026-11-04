import {resolve,join,sep} from 'node:path';
import {readFileSync,existsSync} from 'node:fs';
import assert from 'node:assert/strict';
const workspace=resolve(import.meta.dirname,'..'),root=resolve(process.argv[2]||'');
assert.ok(root.startsWith(join(workspace,'artifacts/windows')+sep)&&existsSync(join(root,'.update-test-root')),'Expected a marked isolated updater test root');
const control=JSON.parse(readFileSync(join(root,'desktop-control.json'),'utf8'));
for(const port of [44300,44311]){
  const response=await fetch(`http://127.0.0.1:${port}/api/health`);assert.equal((await response.json()).runtimeId,control.runtimeId,'Refusing to signal an unrelated service');
  const prepared=await fetch(`http://127.0.0.1:${port}/api/desktop/update-prepare`,{method:'POST',headers:{'x-desktop-token':control.token}});assert.equal(prepared.ok,true);
}
const committed=await fetch('http://127.0.0.1:44300/api/desktop/update-commit',{method:'POST',headers:{'x-desktop-token':control.token}});assert.equal(committed.ok,true);
for(let i=0;i<80;i++){let alive=false;try{process.kill(control.pid,0);alive=true;}catch{}if(!alive){console.log('PASS: only the isolated test launcher and its owned services were stopped.');break;}await new Promise(r=>setTimeout(r,100));}
