import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {beforeAll,expect,it} from 'vitest';
// @ts-expect-error Build utility is intentionally native ESM, not application code.
import {extensionZip} from '../scripts/package-extension.mjs';
let tool:string,root:string;
beforeAll(()=>{root=mkdtempSync(join(tmpdir(),'radar-archive-'));tool=join(root,'ExtractUpdate.exe');execFileSync(join(process.env.WINDIR!,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),['/nologo','/target:exe','/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll','/out:'+tool,resolve('scripts/windows/ExtractUpdate.cs')]);});
it('extracts a valid archive but rejects traversal, aliases, devices and duplicate Windows paths before writing',()=>{
  const valid=join(root,'valid.zip');writeFileSync(valid,extensionZip([{name:'nested/code.js',data:Buffer.from('verified')}])) ;const target=join(root,'valid');expect(spawnSync(tool,[valid,target]).status).toBe(0);expect(readFileSync(join(target,'nested/code.js'),'utf8')).toBe('verified');
  const bad=[['../escape.js'],['nested/../../escape.js'],['/absolute.js'],['file:stream'],['CON.txt'],['folder./file.js'],['nested/file.js','NESTED/FILE.js']];
  for(const [index,names] of bad.entries()){const path=join(root,'bad-'+index+'.zip'),output=join(root,'bad-'+index);writeFileSync(path,extensionZip(names.map(name=>({name,data:Buffer.from('bad')}))));expect(spawnSync(tool,[path,output]).status).toBe(1);expect(existsSync(output)).toBe(false);}
});
