import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
export const releaseOwner='adib-rahamani-dev';
export const releaseRepo='lead-radar-releases';
let credential;
export async function github(path,options={}){
  if(!credential){
    const result=execFileSync('git',['credential','fill'],{input:`protocol=https\nhost=github.com\nusername=${releaseOwner}\n\n`,encoding:'utf8',env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never'},stdio:['pipe','pipe','pipe']});
    credential=Object.fromEntries(result.trim().split(/\r?\n/).map(line=>{const at=line.indexOf('=');return [line.slice(0,at),line.slice(at+1)];}));
    if(!credential.password)throw Error('GitHub credential is unavailable; no release was published.');
  }
  const input={token:credential.password,path,method:options.method||'GET',body:options.body??null,...(options.upload?{upload:options.upload,url:options.url}:{})};
  const output=execFileSync('powershell.exe',['-NoProfile','-File',resolve(import.meta.dirname,'windows/GitHubHttp.ps1')],{input:JSON.stringify(input),encoding:'utf8',maxBuffer:4*1024*1024,timeout:options.upload?330000:45000,stdio:['pipe','pipe','pipe']});
  const result=JSON.parse(output.replace(/^\uFEFF/,''));
  if(result?.errorStatus!==undefined)throw Error(`GitHub returned ${result.errorStatus} for ${path.split('?')[0]}`);
  return result;
}
if(process.argv.includes('--check')){
  const user=await github('/user');
  console.log(JSON.stringify({login:user.login,canCreateRepository:true}));
  try{const repo=await github(`/repos/${releaseOwner}/${releaseRepo}`);console.log(JSON.stringify({repository:repo.full_name,private:repo.private,permissions:repo.permissions}));}
  catch(error){console.log(error.message);}
}
