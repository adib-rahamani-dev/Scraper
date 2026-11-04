import {expect,it} from 'vitest';
import {worker} from './helpers/extension-worker.js';
const selectedSender={id:'test',url:'https://divar.ir/v/item/1',tab:{id:5},frameId:0};
const selectedPayload={source:'divar',url:selectedSender.url,basis:'public-business',confirmed:true,requestId:'selected-request'};
const activeJob=()=>({id:'active',source:'divar',status:'running',stage:'loading',api:'http://127.0.0.1:4300',index:2,processed:2,total:3,tabId:5,urls:Array(3).fill(selectedSender.url),context:{topic:'آزمون'}});
it('holds a running details queue for one selected contact and resumes only after an acknowledged matching save',async()=>{
  const w=worker({captureJob:activeJob()});
  expect((await w.send({action:'contact-permit',payload:selectedPayload},selectedSender)).result.allowed).toBe(true);
  expect(w.local.captureJob).toMatchObject({status:'running',index:2,processed:2,stage:'idle',contactHold:{requestId:'selected-request',tabId:5,saved:false}});
  expect(w.alarms['contact-watch']).toBeTruthy();expect(w.alarms['capture-step']).toBeUndefined();
  w.listeners.alarm!({name:'capture-step'});await w.settle();await w.send({action:'ready'},selectedSender);
  expect(w.chrome.tabs.update).not.toHaveBeenCalled();expect(w.chrome.tabs.sendMessage).not.toHaveBeenCalled();
  w.fetch.mockImplementation(async()=>({ok:true,json:async()=>({saved:true})} as any));
  await w.send({action:'contact',requestId:'selected-request',payload:{source:'divar',ad:{url:selectedSender.url},basis:'public-business',confirmed:true}},selectedSender);
  expect(w.local.captureJob.contactHold.saved).toBe(true);
  expect((await w.send({action:'contact-finish',url:selectedSender.url,requestId:'wrong',success:true},selectedSender)).result.resumed).toBe(false);
  expect((await w.send({action:'contact-finish',url:selectedSender.url,requestId:'selected-request',success:true},selectedSender)).result.resumed).toBe(true);
  expect(w.local.captureJob).toMatchObject({status:'running',index:2,processed:2,reuseTab:true});expect(w.local.captureJob.contactHold).toBeUndefined();expect(w.alarms['capture-step']).toBeTruthy();
  w.local['capture-next-divar']=0;w.listeners.alarm!({name:'capture-step'});await w.settle();
  expect(w.local.captureJob).toMatchObject({index:3,processed:3,stage:'idle'});
  expect(w.chrome.tabs.sendMessage).toHaveBeenCalledWith(5,{command:'detail',context:{topic:'آزمون'}});
  w.listeners.alarm!({name:'capture-step'});await w.settle();expect(w.local.captureJob.status).toBe('completed');
});
it('waits out the existing cooldown without consuming another slot or requiring a second user click',async()=>{
  const deadline=Date.now()+30000,w=worker({captureJob:activeJob(),'capture-next-divar':deadline});
  const result=await w.send({action:'contact-permit',payload:selectedPayload},selectedSender);
  expect(result.result).toMatchObject({allowed:false,retryAt:deadline});expect(w.local.captureJob.index).toBe(2);expect(w.local['capture-hour-divar']).toBeUndefined();
  expect(w.requests.filter(r=>r.path==='/api/extension/ping')).toHaveLength(0);
  expect((await w.send({action:'contact-permit',payload:{...selectedPayload,requestId:'another-request'}},selectedSender)).error).toContain('CONTACT_BUSY');
});
it('never resumes an unconfirmed save, cancelled queue, or CAPTCHA-paused queue',async()=>{
  const w=worker({captureJob:activeJob()});await w.send({action:'contact-permit',payload:selectedPayload},selectedSender);
  expect((await w.send({action:'contact-finish',url:selectedSender.url,requestId:'selected-request',success:true},selectedSender)).result.resumed).toBe(false);
  expect(w.local.captureJob).toMatchObject({status:'paused',index:2});
  for(const status of ['cancelled','paused']){
    const stopped=worker({captureJob:{...activeJob(),status,contactHold:{...selectedPayload,tabId:5,saved:true,expiresAt:Date.now()+10000}}});
    expect((await stopped.send({action:'contact-finish',url:selectedSender.url,requestId:'selected-request',success:true},selectedSender)).result.resumed).toBe(false);
    expect(stopped.local.captureJob.status).toBe(status);expect(stopped.alarms['capture-step']).toBeUndefined();
  }
});
it('recovers an expired selected-contact hold across worker restart without skipping the queue cursor',async()=>{
  const w=worker({captureJob:{...activeJob(),stage:'idle',contactHold:{...selectedPayload,tabId:5,saved:false,expiresAt:Date.now()-1000}}});
  w.listeners.alarm!({name:'contact-watch'});await w.settle();
  expect(w.local.captureJob).toMatchObject({status:'paused',index:2,processed:2});expect(w.local.captureJob.contactHold).toBeUndefined();expect(w.chrome.tabs.update).not.toHaveBeenCalled();
});
it('allows the user to cancel during a selected contact without any later automatic resurrection',async()=>{
  const w=worker({captureJob:activeJob()});await w.send({action:'contact-permit',payload:selectedPayload},selectedSender);await w.send({action:'stop'});
  expect((await w.send({action:'contact-finish',url:selectedSender.url,requestId:'selected-request',success:true},selectedSender)).result.resumed).toBe(false);
  expect(w.local.captureJob).toMatchObject({status:'cancelled',index:2});
});
it('releases a selected-contact hold when its tab closes or the browser restarts, leaving the cursor paused',async()=>{
  for(const event of ['removed','startup','installed']){
    const w=worker({captureJob:activeJob()});await w.send({action:'contact-permit',payload:selectedPayload},selectedSender);
    w.listeners[event]!(5);await w.settle();expect(w.local.captureJob).toMatchObject({status:'paused',index:2,processed:2});expect(w.local.captureJob.contactHold).toBeUndefined();expect(w.alarms['capture-step']).toBeUndefined();
  }
});
it('uses the actual current tab for a selected contact after same-site SPA navigation',async()=>{
  const w=worker({captureJob:{source:'divar',status:'paused'}});
  const sender={id:'test',url:'https://divar.ir/s/tehran',tab:{id:5},frameId:0};
  const result=await w.send({action:'contact-permit',payload:{source:'divar',url:'https://divar.ir/v/item/1',basis:'public-business',confirmed:true}},sender);
  expect(result.result?.allowed).toBe(true);expect(w.chrome.tabs.get).toHaveBeenCalledWith(5);
  expect((await w.send({action:'contact-permit',payload:{source:'sheypoor'}},sender)).error).toContain('CONTACT_SOURCE');
});
it('rejects a selected-contact save if the browser has navigated to a different ad',async()=>{
  const w=worker();w.chrome.tabs.get.mockResolvedValueOnce({id:5,url:'https://divar.ir/v/other/2'});
  const result=await w.send({action:'contact',payload:{source:'divar',ad:{url:'https://divar.ir/v/item/1'}}},{id:'test',url:'https://divar.ir/v/item/1',tab:{id:5}});
  expect(result.error).toContain('تغییر');expect(w.requests).toHaveLength(0);
});
it('enforces a rolling twenty-request hourly cap across worker restarts without clicking or calling the backend',async()=>{
  const times=Array.from({length:20},(_,i)=>Date.now()-3500000+i*1000);
  const w=worker({'capture-hour-divar':times});
  const result=await w.send({action:'contact-permit',payload:{source:'divar',url:'https://divar.ir/v/item/1',basis:'public-business',confirmed:true}},{id:'test',url:'https://divar.ir/v/item/1',tab:{id:5}});
  expect(result.error).toContain('HOURLY_LIMIT');expect(w.requests).toHaveLength(0);expect(w.chrome.tabs.sendMessage).not.toHaveBeenCalled();
  const restored=worker(w.local);expect((await restored.send({action:'contact-permit',payload:{source:'divar',url:'https://divar.ir/v/item/1',basis:'public-business',confirmed:true}},{id:'test',url:'https://divar.ir/v/item/1',tab:{id:5}})).error).toContain('HOURLY_LIMIT');
});
it('waits for the hourly window with the same queue cursor instead of opening another detail tab',async()=>{
  const times=Array.from({length:20},(_,i)=>Date.now()-3500000+i*1000);
  const w=worker({'capture-hour-divar':times,captureJob:{source:'divar',status:'running',stage:'idle',api:'http://127.0.0.1:4300',index:0,urls:['https://divar.ir/v/item/1']}});
  w.listeners.alarm!({name:'capture-step'});await w.settle();expect(w.chrome.tabs.create).not.toHaveBeenCalled();expect(w.local.captureJob.index).toBe(0);expect(w.local.captureJob.message).toContain('سقف ۲۰');expect(w.alarms['capture-step']).toBeTruthy();
});
it('delivers a CAPTCHA alert even when the contact-ready phase fails before the reveal command',async()=>{
  const w=worker({manualNotifications:true});w.chrome.tabs.query.mockResolvedValueOnce([{id:5,url:'https://divar.ir/v/item/1'}]);w.chrome.tabs.sendMessage.mockResolvedValueOnce({error:'کپچا یا محدودیت دسترسی سایت'} as any);
  const result=await w.send({action:'reveal-contact',source:'divar',url:'https://divar.ir/v/item/1',basis:'public-business',confirmed:true},{id:'test',url:'http://127.0.0.1:4300/'});
  expect(result.error).toContain('کپچا');expect(w.local.lastContactAlert?.tabId).toBe(5);expect(w.chrome.notifications.create).toHaveBeenCalledTimes(1);expect(w.chrome.tabs.sendMessage).toHaveBeenCalledTimes(1);
});
it('reports a stopped local server distinctly and keeps the contact quota unused',async()=>{
  const w=worker();w.fetch.mockRejectedValueOnce(new Error('Failed to fetch'));
  expect((await w.send({action:'connection-status'})).result.message).toContain('LOCAL_API_OFFLINE');
  expect(w.local['capture-hour-divar']).toBeUndefined();
});
it('tests desktop notifications without generating a fake CAPTCHA or saved alert',async()=>{
  const w=worker({manualNotifications:true});expect((await w.send({action:'test-notification'})).result.sent).toBe(true);expect(w.chrome.notifications.create).toHaveBeenCalledOnce();expect(w.local.lastContactAlert).toBeUndefined();
});
it('validates a Google Maps place against the live tab after navigating from the search SPA',async()=>{
  const w=worker();const url='https://www.google.com/maps/place/Test-store';w.chrome.tabs.get.mockResolvedValue({id:5,url});
  const payload={source:'google-maps',url,title:'فروشگاه تست',phone:'02112345678',confirmed:true,contactSource:'visible-public-business'};
  expect((await w.send({action:'business-contact',payload},{id:'test',url:'https://www.google.com/maps/search/?api=1&query=test',tab:{id:5}})).error).toBeUndefined();expect(w.requests[0]?.path).toBe('/api/extension/business-contact');
});
it('notifies and preserves the cursor when a managed tab reports a CAPTCHA without a new click',async()=>{
  const w=worker({manualNotifications:true,captureJob:{source:'divar',status:'running',stage:'loading',api:'http://127.0.0.1:4300',tabId:5,index:4,processed:4,total:10,urls:Array(10).fill('https://divar.ir/v/item/1')}});
  const result=await w.send({action:'site-challenge'},{id:'test',url:'https://divar.ir/s/tehran',tab:{id:5}});
  expect(result.result.paused).toBe(true);expect(w.local.captureJob).toMatchObject({status:'paused',index:4,processed:4});expect(w.chrome.notifications.create).toHaveBeenCalledOnce();expect(w.chrome.tabs.sendMessage).not.toHaveBeenCalled();
});
it.each(['http://127.0.0.1:4300','https://lead-radar-jade.vercel.app'])('opens only the local dashboard even after migrating an old endpoint: %s',async(endpoint)=>{
  const w=worker({leadRadarEndpoint:endpoint});expect((await w.send({action:'dashboard'})).error).toBeUndefined();expect(w.chrome.tabs.create).toHaveBeenCalledWith({url:'http://127.0.0.1:4300'});
});
it('enforces a persisted cooldown after the service worker restarts',async()=>{
  const deadline=Date.now()+30000;
  const w=worker({'capture-next-divar':deadline,captureJob:{id:'run-1',source:'divar',status:'running',stage:'idle',urls:['https://divar.ir/v/item/1'],index:0,processed:0,failed:0,total:1,tabId:null,api:'http://127.0.0.1:4300'}});
  w.listeners.alarm!({name:'capture-step'});await w.settle();
  expect(w.chrome.tabs.update).not.toHaveBeenCalled();expect(w.chrome.tabs.create).not.toHaveBeenCalled();
  expect(w.alarms['capture-step']).toEqual({when:deadline});expect(w.local.captureJob.stage).toBe('idle');
});
it('allows one selected-ad contact permit only with confirmation and retains its cooldown',async()=>{
  const w=worker();const sender={id:'test',url:'https://divar.ir/v/item/1',tab:{id:5}};
  const message={action:'contact-permit',payload:{source:'divar',url:sender.url,basis:'public-business',confirmed:true}};
  expect((await w.send({...message,payload:{...message.payload,confirmed:false}},sender)).error).toBeTruthy();
  expect((await w.send({...message,payload:{...message.payload,url:'https://divar.ir/v/other/2'}},sender)).error).toBeTruthy();
  expect((await w.send(message,sender)).result.allowed).toBe(true);
  expect((await w.send(message,sender)).error).toContain('ریت‌لیمیت');
  expect(w.requests).toEqual([{path:'/api/extension/ping',body:null}]);expect(w.chrome.tabs.update).not.toHaveBeenCalled();
  expect((await w.send(message,{id:'test',url:'https://lead-radar-jade.vercel.app/'})).error).toBeTruthy();
});
it('does not reveal or consume contact cooldown when backend authorization is broken',async()=>{
  const w=worker();w.fetch.mockResolvedValueOnce({ok:false,json:async()=>({error:'کلید منقضی شده'})} as any);
  const sender={id:'test',url:'https://divar.ir/v/item/1',tab:{id:5}};
  const result=await w.send({action:'contact-permit',payload:{source:'divar',url:sender.url,basis:'public-business',confirmed:true}},sender);
  expect(result.error).toContain('منقضی');expect(w.local['capture-next-divar']).toBeUndefined();expect(w.chrome.tabs.sendMessage).not.toHaveBeenCalled();
});
it('rejects a foreign sender and keeps login phones out of persistent storage and backend',async()=>{
  const w=worker();expect((await w.send({action:'login',phone:'09123456789',source:'divar'},{url:'https://evil.example',id:'test'})).error).toBeTruthy();
  await w.send({action:'login',phone:'09123456789',source:'divar'});expect(JSON.stringify(w.local)).not.toContain('09123456789');expect(w.requests).toHaveLength(0);expect(w.session['login-12'].phone).toBe('09123456789');
  w.chrome.tabs.sendMessage.mockResolvedValueOnce({state:'awaiting-code',message:'کد را در سایت وارد کن'} as any);
  await w.send({action:'ready'},{id:'test',url:'https://divar.ir/s/iran',tab:{id:12}});expect(w.session['login-12']).toBeUndefined();expect(w.local['loginState-divar'].state).toBe('awaiting-code');expect(w.requests).toHaveLength(0);
});
it('persists the queue and can collect a matching detail after the worker is recreated',async()=>{
  const w=worker();const result=await w.send({action:'start-run',limit:2,search:{source:'divar',context:{topic:'موبایل',searchUrl:'https://divar.ir/s/qazvin?q=mobile'},items:[{url:'https://divar.ir/v/item/1'},{url:'https://divar.ir/v/item/1'}]}},{id:'test',url:'https://divar.ir/s/qazvin?q=mobile',tab:{id:5}});
  expect(result.result.urls).toHaveLength(1);w.listeners.alarm!({name:'capture-step'});await w.settle();expect(w.local.captureJob.stage).toBe('loading');
  const restored=worker(w.local);await restored.send({action:'ready'},{id:'test',url:'https://divar.ir/v/item/1',tab:{id:12}});
  expect(restored.local.captureJob.processed).toBe(1);expect(restored.requests.find(r=>r.path.endsWith('/capture'))?.body.runId).toBe('run-1');
  restored.listeners.alarm!({name:'capture-step'});await restored.settle();expect(restored.local.captureJob.status).toBe('completed');
});
it('accepts only trusted panel controls and never exposes the connection token',async()=>{
  const w=worker();const panel={id:'test',url:'http://127.0.0.1:4300/'};
  const token='A'.repeat(43);expect((await w.send({action:'configure',token},panel)).error).toBeUndefined();
  expect(w.local.leadRadarToken).toBe(token);const status=await w.send({action:'status'},panel);expect(status.result.connected).toBe(true);expect(JSON.stringify(status)).not.toContain(token);
  expect((await w.send({action:'contact',payload:{source:'divar'}},panel)).error).toBeTruthy();
  expect((await w.send({action:'configure',token},{id:'test',url:'https://evil.example/'})).error).toBeTruthy();
});
it('keeps the CAPTCHA cursor across restart, shows a badge and resumes the solved tab without navigation',async()=>{
  const initial={captureJob:{id:'r',source:'divar',status:'running',stage:'loading',urls:['https://divar.ir/v/item/1'],index:0,processed:0,failed:0,total:1,tabId:12,api:'http://127.0.0.1:4300',context:{topic:'کیف'}}};
  const w=worker(initial);w.chrome.tabs.sendMessage.mockResolvedValueOnce({error:'captcha'} as any);
  await w.send({action:'ready'},{id:'test',url:'https://divar.ir/v/item/1',tab:{id:12}});
  expect(w.local.captureJob).toMatchObject({status:'paused',index:0,processed:0});expect(w.local.captureJob.pausedAt).toBeTruthy();expect(w.chrome.action.setBadgeText).toHaveBeenCalledWith({text:'!'});expect(w.alarms['capture-step']).toBeUndefined();
  const restored=worker(w.local);const panel={id:'test',url:'http://127.0.0.1:4300/'};const status=await restored.send({action:'status'},panel);
  expect(status.result.job).toMatchObject({id:'r',source:'divar',status:'paused',index:0,resumable:true});
  expect((await restored.send({action:'focus'},panel)).error).toBeUndefined();expect(restored.chrome.tabs.update).toHaveBeenCalledWith(12,{active:true});
  expect(restored.local.captureJob.status).toBe('paused');expect(restored.chrome.tabs.sendMessage).not.toHaveBeenCalled();
  await restored.send({action:'resume'},panel);restored.listeners.alarm!({name:'capture-step'});await restored.settle();
  expect(restored.local.captureJob).toMatchObject({processed:1,index:1});expect((restored.chrome.tabs.update.mock.calls as unknown as Array<[number,Record<string,unknown>]>).every(call=>!('url' in call[1]))).toBe(true);expect(restored.chrome.action.setBadgeText).toHaveBeenCalledWith({text:''});
});
it('focuses only a paused official queue and never accepts a foreign-page command',async()=>{
  const w=worker({captureJob:{id:'r',source:'divar',status:'paused',urls:['https://divar.ir/v/item/1'],index:0,tabId:null}});
  expect((await w.send({action:'focus'},{id:'test',url:'https://evil.example/'})).error).toBeTruthy();expect(w.chrome.tabs.create).not.toHaveBeenCalled();
  expect((await w.send({action:'focus'})).error).toBeUndefined();expect(w.chrome.tabs.update).toHaveBeenCalledWith(12,{url:'https://divar.ir/v/item/1'});expect(w.local.captureJob.status).toBe('paused');
});
it('reports the exact browser session state and version without backend requests or SMS',async()=>{
  const w=worker();w.chrome.tabs.query.mockResolvedValueOnce([{id:5,url:'https://divar.ir/',active:true}]);
  w.chrome.tabs.sendMessage.mockResolvedValueOnce({state:'signed-in',message:'ورود فعال است'} as any);
  const result=await w.send({action:'login-status'});expect(result.result).toMatchObject({version:'3.0.0',sites:[{source:'divar',state:'signed-in'},{source:'sheypoor',state:'not-open'}]});
  expect(w.requests).toHaveLength(0);expect(w.chrome.tabs.create).not.toHaveBeenCalled();
});
it('reuses an already authenticated browser tab without requesting another code',async()=>{
  const w=worker();w.chrome.tabs.query.mockResolvedValueOnce([{id:5,url:'https://divar.ir/',active:true}]);w.chrome.tabs.sendMessage.mockResolvedValueOnce({state:'signed-in',message:'ورود فعال است'} as any);
  await w.send({action:'login',source:'divar',phone:'09123456789'});expect(w.chrome.tabs.create).not.toHaveBeenCalled();expect(w.session).toEqual({});expect(w.local['loginState-divar'].state).toBe('signed-in');expect(w.requests).toHaveLength(0);
});
it('dispatches one selected contact reveal from the panel, never retries the click',async()=>{
  const w=worker();w.chrome.tabs.query.mockResolvedValueOnce([{id:5,url:'https://divar.ir/v/item/1',active:true}]);
  w.chrome.tabs.sendMessage.mockResolvedValueOnce({ready:true} as any).mockResolvedValueOnce({error:'کپچا؛ دستی حل کن'} as any);
  const result=await w.send({action:'reveal-contact',source:'divar',url:'https://divar.ir/v/item/1',confirmed:true,basis:'public-business'},{id:'test',url:'http://127.0.0.1:4300/'});
  expect(result.error).toContain('کپچا');expect(w.chrome.tabs.sendMessage.mock.calls).toHaveLength(2);expect(w.chrome.tabs.create).not.toHaveBeenCalled();expect(w.requests).toHaveLength(0);
});
it('rejects unconfirmed or foreign selected-contact commands before opening a tab',async()=>{
  const w=worker();const message={action:'reveal-contact',source:'divar',url:'https://divar.ir/v/item/1',basis:'public-business',confirmed:true};
  expect((await w.send({...message,confirmed:false})).error).toBeTruthy();expect((await w.send({...message,url:'https://evil.example/v/item/1'})).error).toBeTruthy();expect((await w.send(message,{id:'test',url:'https://evil.example/'})).error).toBeTruthy();expect(w.chrome.tabs.query).not.toHaveBeenCalled();
});
it('creates a fresh official tab when the resumed browser no longer has the saved tab',async()=>{
  const w=worker({captureJob:{id:'r',source:'divar',status:'paused',stage:'idle',urls:['https://divar.ir/v/item/1'],index:0,processed:0,failed:0,total:1,tabId:99,api:'http://127.0.0.1:4300'}});
  w.chrome.tabs.get.mockRejectedValueOnce(new Error('tab missing'));
  await w.send({action:'resume'});w.listeners.alarm!({name:'capture-step'});await w.settle();
  expect(w.chrome.tabs.create).toHaveBeenCalled();expect(w.chrome.tabs.update).toHaveBeenCalledWith(12,{url:'https://divar.ir/v/item/1'});expect(w.local.captureJob).toMatchObject({index:0,tabId:12,status:'running'});
});
it('migrates an old destination without leaking its token or modifying the local run database',async()=>{
  const w=worker({leadRadarEndpoint:'https://lead-radar-jade.vercel.app',leadRadarToken:'old-cloud-secret',captureJob:{id:'old-cloud-id',source:'divar',status:'running',stage:'loading',index:3,processed:3,total:10,api:'https://lead-radar-jade.vercel.app'}});
  const result=await w.send({action:'status'});
  expect(result.result).toMatchObject({connected:false,endpoint:'http://127.0.0.1:4300',job:{status:'paused',index:3,resumable:false}});
  expect(w.local.leadRadarToken).toBeUndefined();expect(w.local.captureJob.destinationRetired).toBe(true);expect(w.requests).toHaveLength(0);
  expect((await w.send({action:'resume'})).error).toContain('مقصد قبلی');await w.send({action:'stop'});expect(w.requests).toHaveLength(0);expect(w.local.captureJob.status).toBe('cancelled');
  expect((await w.send({action:'configure',token:'A'.repeat(43)},{id:'test',url:'https://lead-radar-jade.vercel.app/'})).error).toBeTruthy();
});
it('safely reuses only an extension-owned search tab and never navigates an arbitrary site tab',async()=>{
  const w=worker({'ownedTab-divar':44});w.chrome.tabs.get.mockResolvedValueOnce({id:44,url:'https://divar.ir/s/qazvin'});
  await w.send({action:'search',source:'divar',topic:'کیف',city:'qazvin'});expect(w.chrome.tabs.create).not.toHaveBeenCalled();expect(w.chrome.tabs.update).toHaveBeenCalledWith(44,{url:'https://divar.ir/s/qazvin?q=%DA%A9%DB%8C%D9%81',active:true});
  const foreign=worker({'ownedTab-divar':44});foreign.chrome.tabs.get.mockResolvedValueOnce({id:44,url:'https://example.com/'});
  await foreign.send({action:'search',source:'divar',topic:'کیف'});expect(foreign.chrome.tabs.create).toHaveBeenCalledTimes(1);expect((foreign.chrome.tabs.update.mock.calls as unknown as Array<[number,unknown]>).every(call=>call[0]!==44)).toBe(true);
});
it.each(['google-maps','neshan','balad'])('opens %s search without automatically reading or collecting any business contact',async(source)=>{
  const w=worker();const result=await w.send({action:'search',source,topic:'لوازم التحریر',city:'tehran'});
  expect(result.result).toMatchObject({opened:true,mode:'selected-public-business'});expect(w.requests).toHaveLength(0);expect(w.local.captureJob).toBeUndefined();expect(w.chrome.tabs.sendMessage).not.toHaveBeenCalled();expect(w.local[`ownedTab-${source}`]).toBe(12);
});
it('captures only the explicitly selected official business and never accepts general map search pages',async()=>{
  const w=worker();const panel={id:'test',url:'http://127.0.0.1:4300/'};const url='https://balad.ir/p/example-store';
  expect((await w.send({action:'capture-business',source:'balad',url,confirmed:false},panel)).error).toBeTruthy();
  expect((await w.send({action:'capture-business',source:'google-maps',url:'https://www.google.com/maps/search/?api=1&query=test',confirmed:true},panel)).error).toBeTruthy();expect(w.chrome.tabs.query).not.toHaveBeenCalled();
  w.chrome.tabs.query.mockResolvedValueOnce([{id:6,url}]);w.chrome.tabs.sendMessage.mockResolvedValueOnce({ready:true} as any).mockResolvedValueOnce({saved:true,source:'balad',url} as any);
  expect((await w.send({action:'capture-business',source:'balad',url,confirmed:true},panel)).result.saved).toBe(true);
  expect(w.chrome.tabs.sendMessage.mock.calls).toEqual([[6,{command:'business-ready'}],[6,{command:'capture-business',expectedUrl:url,confirmed:true}]]);expect(w.chrome.tabs.create).not.toHaveBeenCalled();
});
it('validates the source tab before forwarding a visible public business to the local API',async()=>{
  const w=worker();const url='https://neshan.org/maps/places/example';const sender={id:'test',url,tab:{id:2}};
  w.chrome.tabs.get.mockResolvedValue({id:2,url});
  const payload={source:'neshan',url,title:'فروشگاه نمونه',phone:'02112345678',confirmed:true,contactSource:'visible-public-business'};
  expect((await w.send({action:'business-contact',payload:{...payload,url:'https://neshan.org/maps/places/other'}},sender)).error).toContain('تطابق');
  await w.send({action:'business-contact',payload},sender);expect(w.requests).toEqual([{path:'/api/extension/business-contact',body:payload}]);
  expect(w.fetch.mock.calls.every(([url])=>url.startsWith('http://127.0.0.1:4300/'))).toBe(true);
});
it('captures a single open place without a pasted URL, but refuses ambiguous or search-only tabs',async()=>{
  const w=worker(),url='https://balad.ir/p/open-place',panel={id:'test',url:'http://127.0.0.1:4300/'};
  w.chrome.tabs.query.mockResolvedValue([{id:6,url}]);
  w.chrome.tabs.sendMessage.mockResolvedValueOnce({ready:true} as any).mockResolvedValueOnce({saved:true,url} as any);
  expect((await w.send({action:'capture-business',source:'balad',confirmed:true},panel)).result).toMatchObject({saved:true,url});
  expect(w.chrome.tabs.create).not.toHaveBeenCalled();
  w.chrome.tabs.query.mockResolvedValue([{id:6,url},{id:7,url:'https://balad.ir/p/other-place'}]);
  expect((await w.send({action:'capture-business',source:'balad',confirmed:true},panel)).error).toContain('چند مکان');
  w.chrome.tabs.query.mockResolvedValue([{id:6,url:'https://balad.ir/'}]);
  expect((await w.send({action:'capture-business',source:'balad',confirmed:true},panel)).error).toContain('اول صفحه');
});
it('enforces a persistent rolling limit and cooldown for automatic public-place saves',async()=>{
  const url='https://balad.ir/p/open-place',payload={source:'balad',url,title:'فروشگاه تست',phone:'02112345678',confirmed:true,contactSource:'visible-public-business'},sender={id:'test',url,tab:{id:2}};
  const w=worker();w.chrome.tabs.get.mockResolvedValue({id:2,url});
  await w.send({action:'business-contact',payload,automatic:true},sender);
  expect(w.requests.map(r=>r.path)).toEqual(['/api/extension/ping','/api/extension/business-contact']);
  expect(w.local['capture-hour-balad']).toHaveLength(1);
  expect((await w.send({action:'business-contact',payload,automatic:true},sender)).error).toContain('AUTO_COOLDOWN');
  const limited=worker({'capture-hour-balad':Array.from({length:20},(_,i)=>Date.now()-i*1000)});limited.chrome.tabs.get.mockResolvedValue({id:2,url});
  expect((await limited.send({action:'business-contact',payload,automatic:true},sender)).error).toContain('HOURLY_LIMIT');
  expect(limited.requests.some(r=>r.path.endsWith('business-contact'))).toBe(false);
});
it('persists a selected-contact CAPTCHA alert, optionally notifies, and acknowledges without retrying any contact click',async()=>{
  const w=worker({manualNotifications:true});const url='https://divar.ir/v/item/1';const sender={id:'test',url,tab:{id:5}};
  const message={action:'contact-alert',message:'کپچا؛ لطفاً دستی حل کن'};
  await w.send(message,sender);await w.send(message,sender);
  expect(w.local.lastContactAlert).toMatchObject({source:'divar',url,tabId:5});expect(w.chrome.notifications.create).toHaveBeenCalledTimes(1);expect(w.chrome.action.setBadgeText).toHaveBeenCalledWith({text:'!'});
  const panel={id:'test',url:'http://127.0.0.1:4300/'};const status=(await w.send({action:'status'},panel)).result;
  expect(status.lastContactAlert).toMatchObject({source:'divar',url});expect(JSON.stringify(status)).not.toContain('test-key');
  expect((await w.send({action:'clear-contact-alert',url:'https://divar.ir/v/other/2'},panel)).error).toContain('تطابق');
  await w.send({action:'clear-contact-alert',source:'divar',url},panel);expect(w.local.lastContactAlert).toBeUndefined();expect(w.chrome.tabs.sendMessage).not.toHaveBeenCalled();expect(w.requests).toHaveLength(0);
  const muted=worker();await muted.send(message,sender);expect(muted.chrome.notifications.create).not.toHaveBeenCalled();expect(muted.local.lastContactAlert).toBeTruthy();
});
it('opens the stored selected-contact alert only, not an arbitrary URL supplied by the caller',async()=>{
  const w=worker({lastContactAlert:{source:'divar',url:'https://divar.ir/v/item/1',tabId:5,pausedAt:new Date().toISOString()}});
  await w.send({action:'focus-contact',url:'https://evil.example/'});expect(w.chrome.tabs.update).toHaveBeenCalledWith(5,{active:true});expect(w.chrome.tabs.create).not.toHaveBeenCalled();expect(w.chrome.tabs.sendMessage).not.toHaveBeenCalled();
});
