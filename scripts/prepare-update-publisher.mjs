import {generateKeyPairSync,createHash,createPublicKey} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {releaseOwner,releaseRepo} from './release-github.mjs';
const root=resolve(import.meta.dirname,'..');
export const signingKeyPath=join(process.env.LOCALAPPDATA||'', 'LeadRadarPublisher','release-private.pem');
export function preparePublisher(){
  if(!process.env.LOCALAPPDATA)throw Error('LOCALAPPDATA is required for the local publisher key.');
  if(!existsSync(signingKeyPath)){
    if(existsSync(join(root,'update-public.json')))throw Error('The pinned publisher private key is missing. Restore it; do not silently replace the trust root.');
    mkdirSync(resolve(signingKeyPath,'..'),{recursive:true});
    const pair=generateKeyPairSync('rsa',{modulusLength:3072,publicKeyEncoding:{type:'spki',format:'pem'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
    writeFileSync(signingKeyPath,pair.privateKey,{flag:'wx',mode:0o600});
  }
  const key=createPublicKey(readFileSync(signingKeyPath));
  const der=key.export({type:'spki',format:'der'});
  const manifestKey=der.toString('base64');
  const extensionId=createHash('sha256').update(der).digest('hex').slice(0,32).replace(/[0-9a-f]/g,n=>String.fromCharCode(97+parseInt(n,16)));
  const config={format:'lead-radar-update-trust-v1',repository:`${releaseOwner}/${releaseRepo}`,publicKey:key.export({type:'spki',format:'pem'}),extensionId,manifestKey};
  const target=join(root,'update-public.json');
  if(existsSync(target)&&readFileSync(target,'utf8')!==JSON.stringify(config,null,2)+'\n')throw Error('Pinned publisher configuration differs; explicit trust migration is required.');
  writeFileSync(target,JSON.stringify(config,null,2)+'\n');
  return config;
}
if(process.argv[1]&&resolve(process.argv[1])===resolve(import.meta.filename)){const config=preparePublisher();console.log(JSON.stringify({repository:config.repository,extensionId:config.extensionId,privateKeyLocation:signingKeyPath,privateKeyPublished:false}));}
