import {execFileSync} from 'node:child_process';
import {cpSync,existsSync,mkdirSync,readFileSync,writeFileSync,readdirSync,statSync} from 'node:fs';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {extensionFiles} from './package-extension.mjs';

if(process.platform!=='win32'||process.arch!=='x64')throw Error('Build on Windows x64.');
const root=resolve(import.meta.dirname,'..');
const csc=join(process.env.WINDIR||'C:/Windows','Microsoft.NET/Framework64/v4.0.30319/csc.exe');
if(!existsSync(csc))throw Error('The Windows .NET Framework compiler is required on the BUILD computer.');
const stamp=new Date().toISOString().replace(/[-:T.Z]/g,'').slice(0,14);
const version=JSON.parse(readFileSync(join(root,'extension/manifest.json'),'utf8')).version;
const trust=JSON.parse(readFileSync(join(root,'update-public.json'),'utf8'));
if(JSON.parse(readFileSync(join(root,'extension/manifest.json'),'utf8')).key!==trust.manifestKey)throw Error('Extension identity differs from the pinned native updater identity.');
if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('Invalid package version.');
const buildId=`${version}-${stamp}`;
const output=join(root,'artifacts/windows',buildId);mkdirSync(output,{recursive:true});
const app=join(output,'payload');mkdirSync(app);
const copy=(from,to)=>{mkdirSync(resolve(to,'..'),{recursive:true});cpSync(from,to,{recursive:true});};
console.log('Packaging compiled servers, web UI and extension (no databases or environment files).');
for(const area of ['server','shared','companion']){
  const from=join(root,'dist/server/src',area);const to=join(app,'server/src',area);mkdirSync(to,{recursive:true});
  for(const file of readdirSync(from))if(file.endsWith('.js'))copy(join(from,file),join(to,file));
}
copy(join(root,'dist/web'),join(app,'dist/web'));
copy(join(root,'update-public.json'),join(app,'update-public.json'));
copy(join(root,'docs/geography-license.txt'),join(app,'geography-license.txt'));
for(const file of [...extensionFiles,'build-info.json'])copy(join(root,'extension',file),join(app,'extension',file));
copy(join(root,'src/companion/ui'),join(app,'src/companion/ui'));
copy(join(root,'src/companion/overlay.js'),join(app,'src/companion/overlay.js'));
copy(join(root,'src/web/public/lead-radar-extension.zip'),join(app,'src/web/public/lead-radar-extension.zip'));
writeFileSync(join(app,'package.json'),JSON.stringify({name:'lead-radar-desktop-runtime',version,type:'module',private:true}));
writeFileSync(join(app,'runtime-id.txt'),buildId);
writeFileSync(join(app,'README.txt'),'Lead Radar local Windows edition.\r\nChrome extension: extract extension/, Load unpacked in chrome://extensions, connect from the local panel.\r\nData stays in %LOCALAPPDATA%/LeadRadar/data. Installer never ships user data.\r\nExit using the tray icon.\r\n');
const npmCmd=join(process.execPath,'../node_modules/npm/bin/npm-cli.js');
const npmCli=resolve(npmCmd);
if(!existsSync(npmCli))throw Error('npm CLI not found next to the build Node runtime.');
const tree=execFileSync(process.execPath,[npmCli,'ls','--omit=dev','--all','--parseable'],{cwd:root,encoding:'utf8',maxBuffer:4*1024*1024}).trim().split(/\r?\n/).filter(path=>path!==root&&path.includes('node_modules'));
for(const modulePath of tree){const location=relative(root,modulePath);if(isAbsolute(location)||location.startsWith('..'))throw Error('Dependency outside workspace: '+modulePath);copy(modulePath,join(app,location));}
copy(process.execPath,join(app,'runtime/node.exe'));
const nodeLicense=join(process.execPath,'../LICENSE');
if(existsSync(resolve(nodeLicense)))copy(resolve(nodeLicense),join(app,'runtime/NODE-LICENSE.txt'));
else {
  const cache=join(root,'artifacts/windows/cache',`NODE-LICENSE-${process.version}.txt`);mkdirSync(resolve(cache,'..'),{recursive:true});
  let license;
  if(existsSync(cache))license=readFileSync(cache,'utf8');else {const response=await fetch(`https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`,{signal:AbortSignal.timeout(20000)});if(!response.ok)throw Error('Could not fetch official Node license.');license=await response.text();writeFileSync(cache,license);}
  if(!license.includes('Copyright Node.js contributors'))throw Error('Unexpected license document.');
  writeFileSync(join(app,'runtime/NODE-LICENSE.txt'),license);
}
writeFileSync(join(app,'BUILD.json'),JSON.stringify({version,extensionVersion:version,buildId,nodeVersion:process.version,platform:'windows-x64',builtAt:new Date().toISOString(),storage:'local-only'},null,2));
const wv2Cache=join(root,'artifacts/windows/cache/webview2');mkdirSync(wv2Cache,{recursive:true});
const wv2Nupkg=join(wv2Cache,'Microsoft.Web.WebView2.nupkg');
if(!existsSync(wv2Nupkg)){
  console.log('Downloading Microsoft.Web.WebView2 runtime bindings...');
  const res=await fetch('https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/1.0.2903.40',{signal:AbortSignal.timeout(30000)});
  if(!res.ok)throw Error('Could not download Microsoft.Web.WebView2 NuGet package.');
  writeFileSync(wv2Nupkg,Buffer.from(await res.arrayBuffer()));
}
const wv2Extract=join(wv2Cache,'extracted');
if(!existsSync(join(wv2Extract,'Microsoft.Web.WebView2.WinForms.dll'))||!existsSync(join(wv2Extract,'WebView2Loader.dll'))){
  mkdirSync(wv2Extract,{recursive:true});
  execFileSync('powershell.exe',['-NoProfile','-Command',`Add-Type -AssemblyName System.IO.Compression.FileSystem; $z=[System.IO.Compression.ZipFile]::OpenRead('${wv2Nupkg.replace(/'/g,"''")}'); try { foreach($e in $z.Entries){ if($e.FullName -in @('lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll','runtimes/win-x64/native/WebView2Loader.dll')){ [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e,'${wv2Extract.replace(/'/g,"''")}\\'+[System.IO.Path]::GetFileName($e.FullName),$true) } } } finally { $z.Dispose() }`],{stdio:'inherit'});
}
for(const dll of ['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll'])copy(join(wv2Extract,dll),join(app,dll));
const info=join(output,'AssemblyInfo.cs');writeFileSync(info,`using System.Reflection;\n[assembly:AssemblyVersion("${version}.0")]\n[assembly:AssemblyFileVersion("${version}.0")]\n[assembly:AssemblyProduct("Lead Radar Local")]\n[assembly:AssemblyInformationalVersion("${buildId}")]\n`);
const flags=['/nologo','/target:winexe','/platform:x64','/optimize+','/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll','/reference:Microsoft.CSharp.dll','/reference:System.Web.Extensions.dll'];
execFileSync(csc,[...flags,`/reference:${join(app,'Microsoft.Web.WebView2.Core.dll')}`,`/reference:${join(app,'Microsoft.Web.WebView2.WinForms.dll')}`,`/out:${join(app,'LeadRadar.exe')}`,join(root,'scripts/windows/Launcher.cs'),info],{stdio:'inherit'});
for(const source of ['NativeHost','ExtractUpdate','FetchUpdate'])execFileSync(csc,['/nologo','/target:exe','/platform:x64','/optimize+','/reference:System.Web.Extensions.dll','/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll',`/out:${join(app,source+'.exe')}`,join(root,'scripts/windows',source+'.cs')],{stdio:'inherit'});
const payload=join(output,'payload.zip');
execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',join(root,'scripts/windows/Build-Payload.ps1'),'-AppPath',app,'-ZipPath',payload],{stdio:'inherit'});
const setup=join(output,`LeadRadar-Setup-${version}-x64.exe`);
execFileSync(csc,[...flags,'/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll',`/resource:${payload},payload.zip`,`/out:${setup}`,join(root,'scripts/windows/Setup.cs'),info],{stdio:'inherit'});
const checksum=createHash('sha256').update(readFileSync(setup)).digest('hex');writeFileSync(join(output,'SHA256.txt'),checksum+'  '+setup.split(/[\\/]/).at(-1)+'\r\n');
writeFileSync(join(output,'package-report.json'),JSON.stringify({buildId,installer:setup,bytes:statSync(setup).size,sha256:checksum,appPath:app},null,2));
console.log(JSON.stringify({installer:setup,megabytes:Math.round(statSync(setup).size/1024/1024),sha256:checksum},null,2));
