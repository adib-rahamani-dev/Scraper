import {readFileSync,readdirSync} from 'node:fs';
import {resolve,join,sep} from 'node:path';
import assert from 'node:assert/strict';
import {extensionFiles} from './package-extension.mjs';
const root=resolve(import.meta.dirname,'..'),release=resolve(process.argv[2]||'');
assert.ok(release.startsWith(join(root,'artifacts/windows')+sep),'Expected a generated release directory');
const report=JSON.parse(readFileSync(join(release,'package-report.json'),'utf8'));
const verified=join(release,'verification-final'),app=join(verified,'apps',report.buildId);
assert.match(readFileSync(join(verified,'self-test-result.txt'),'utf8'),/^PASS/);
for(const name of [...extensionFiles,'build-info.json']){
  const expected=readFileSync(join(root,'extension',name),'utf8').replace(/\r\n/g,'\n');
  assert.equal(readFileSync(join(app,'extension',name),'utf8').replace(/\r\n/g,'\n'),expected,name);
  assert.equal(readFileSync(join(verified,'extension',name),'utf8').replace(/\r\n/g,'\n'),expected,'stable '+name);
}
assert.deepEqual(readdirSync(join(app,'extension')).sort(),[...extensionFiles,'build-info.json'].sort());
for(const name of ['lead-radar-extension.zip','lead-radar-extension.json'])assert.deepEqual(readFileSync(join(app,'dist/web',name)),readFileSync(join(root,'src/web/public',name)),name);
assert.deepEqual(readFileSync(join(app,'dist/web/index.html')),readFileSync(join(root,'dist/web/index.html')));
for(const name of readdirSync(join(root,'dist/web/assets')))assert.deepEqual(readFileSync(join(app,'dist/web/assets',name)),readFileSync(join(root,'dist/web/assets',name)),name);
for(const name of readdirSync(join(root,'dist/web/fonts')))assert.deepEqual(readFileSync(join(app,'dist/web/fonts',name)),readFileSync(join(root,'dist/web/fonts',name)),'font '+name);
console.log('PASS: verified EXE contains the current web assets, stable/source extension files and identical download package.');
