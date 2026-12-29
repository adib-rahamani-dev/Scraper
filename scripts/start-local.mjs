import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageExtension } from './package-extension.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (!existsSync(resolve(root,'dist/web/index.html'))) {
  console.error('Run npm run build first.');process.exit(1);
}
if (!existsSync(resolve(root,'src/web/public/lead-radar-extension.zip'))) {
  await packageExtension(root);
}
const children=[];
const services=[{port:4300,entry:'src/server/index.ts',probe:'/api/health',name:'Local panel'},{port:4311,entry:'src/companion/server.ts',probe:'/api/state',name:'Optional companion service'}];
for(const service of services){
  try{
    const response=await fetch(`http://127.0.0.1:${service.port}${service.probe}`,{signal:AbortSignal.timeout(1500)});
    const payload=response.ok?await response.json().catch(()=>null):null;
    const recognized=service.port===4300?payload?.service==='lead-radar':Array.isArray(payload?.sources)&&Array.isArray(payload?.cities)&&typeof payload?.count==='number';
    if(recognized){console.log(`${service.name} already running on ${service.port}; reusing, not restarting.`);continue;}
    throw new Error('Port occupied by an unrecognized service');
  }catch(error){
    if(error.message==='Port occupied by an unrecognized service'){console.error(error.message,service.port);process.exitCode=1;continue;}
    const child=spawn(process.execPath,['--import','tsx',service.entry],{cwd:root,stdio:'inherit',windowsHide:true,env:{...process.env,VERCEL:'',PORT:String(service.port)}});
    children.push(child);child.on('error',error=>{console.error(service.name,error.message);process.exitCode=1;});
  }
}
console.log('Open http://127.0.0.1:4300/ in Chrome with the local extension. No browser window is launched automatically.');
function stop(){for(const child of children)child.kill();}
process.on('SIGINT',()=>{stop();});process.on('SIGTERM',()=>{stop();});
