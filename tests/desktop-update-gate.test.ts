import {mkdtempSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import express from 'express';
import {expect,it} from 'vitest';
import {installDesktopUpdateGate} from '../src/shared/desktop-update-gate.js';
it('requires the launcher token, refuses unfinished queues, blocks new mutations and only signals the owned launcher',async()=>{
  const previous={token:process.env.LEAD_RADAR_CONTROL_TOKEN,signal:process.env.LEAD_RADAR_UPDATE_SIGNAL};
  process.env.LEAD_RADAR_CONTROL_TOKEN='fixture-owner-token';const signal=join(mkdtempSync(join(tmpdir(),'radar-gate-')),'ready.signal');process.env.LEAD_RADAR_UPDATE_SIGNAL=signal;
  const app=express();let active=1;installDesktopUpdateGate(app,()=>active);app.post('/api/start',(_req,res)=>res.json({started:true}));app.get('/api/status',(_req,res)=>res.json({ok:true}));
  const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));const address=server.address() as {port:number};
  const request=(path:string,token='fixture-owner-token',method='POST')=>fetch(`http://127.0.0.1:${address.port}/api/${path}`,{method,headers:{'x-desktop-token':token}});
  try{
    expect((await request('desktop/update-prepare','wrong')).status).toBe(403);
    expect((await request('desktop/update-prepare')).status).toBe(409);expect(existsSync(signal)).toBe(false);
    active=0;expect((await request('desktop/update-prepare')).status).toBe(200);expect((await request('start')).status).toBe(409);expect((await request('status','fixture-owner-token','GET')).status).toBe(200);
    expect((await request('desktop/update-commit')).status).toBe(200);expect(readFileSync(signal,'utf8')).toBe('fixture-owner-token');
    expect((await request('desktop/update-unlock')).status).toBe(200);expect((await request('start')).status).toBe(200);
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));if(previous.token===undefined)delete process.env.LEAD_RADAR_CONTROL_TOKEN;else process.env.LEAD_RADAR_CONTROL_TOKEN=previous.token;if(previous.signal===undefined)delete process.env.LEAD_RADAR_UPDATE_SIGNAL;else process.env.LEAD_RADAR_UPDATE_SIGNAL=previous.signal;}
});
