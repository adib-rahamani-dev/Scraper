import {readFileSync,writeFileSync,copyFileSync,statSync} from 'node:fs';
import {resolve,join,sep} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'..');
const release=resolve(process.argv[2]||'');
if(!release.startsWith(join(root,'artifacts/windows')+sep))throw Error('Expected a generated Windows release directory.');
const verification=readFileSync(join(release,'verification-final/self-test-result.txt'),'utf8');
if(!verification.startsWith('PASS'))throw Error('Release has not passed verification.');
const report=JSON.parse(readFileSync(join(release,'package-report.json'),'utf8'));
const allowUnsignedDev=(process.argv.includes('--allow-unsigned-dev')||process.env.LEAD_RADAR_ALLOW_UNSIGNED_DEV==='1')&&process.env.LEAD_RADAR_RELEASE_BUILD!=='1';
if(report.authenticodeSigned!==true&&!allowUnsignedDev){
  throw Error('Release installer is NOT Authenticode-signed. Sign it on Windows before finalizing, or pass --allow-unsigned-dev ONLY for non-release local testing.');
}
const name=report.installer.split(/[\\/]/).at(-1);
if(!/^LeadRadar-Setup-\d+\.\d+\.\d+-x64\.exe$/.test(name))throw Error('Invalid installer filename.');
const installer=join(release,name);
const sha256=createHash('sha256').update(readFileSync(installer)).digest('hex');
Object.assign(report,{sha256,bytes:statSync(installer).size,verification,verifiedAt:new Date().toISOString()});
writeFileSync(join(release,'package-report.json'),JSON.stringify(report,null,2));writeFileSync(join(release,'SHA256.txt'),sha256+'  '+name+'\r\n');
copyFileSync(installer,join(root,'artifacts',name));copyFileSync(join(release,'SHA256.txt'),join(root,'artifacts','LeadRadar-Setup-SHA256.txt'));
const version=name.match(/^LeadRadar-Setup-(.+)-x64\.exe$/)[1];
const extension=join(root,'artifacts',`LeadRadar-Extension-${version}.zip`);
copyFileSync(join(release,'verification-final/apps',report.buildId,'dist/web/lead-radar-extension.zip'),extension);
console.log(JSON.stringify({installer:join(root,'artifacts',name),extension,bytes:report.bytes,sha256,verification},null,2));
