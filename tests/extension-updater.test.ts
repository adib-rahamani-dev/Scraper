import {expect,it} from 'vitest';
import {worker} from './helpers/extension-worker.js';
const panel={id:'test',url:'http://127.0.0.1:4300/'};
it('allows update controls only from the owned popup or local panel and never applies during an unfinished job',async()=>{
  const w=worker({captureJob:{status:'paused'}});
  expect((await w.send({action:'update-apply',version:'3.3.0',confirmed:true},panel)).error).toContain('صف');expect(w.chrome.runtime.sendNativeMessage).not.toHaveBeenCalled();
  expect((await w.send({action:'update-check'},{id:'test',url:'https://divar.ir/v/item/1',tab:{id:5}})).error).toBeTruthy();expect(w.chrome.runtime.sendNativeMessage).not.toHaveBeenCalled();
});
it('locks new work while applying a signed update, then reloads only after the installed app is healthy',async()=>{
  const w=worker();w.chrome.runtime.sendNativeMessage.mockResolvedValueOnce({result:{applying:true,version:'3.3.0'}} as any);
  expect((await w.send({action:'update-apply',version:'3.3.0',confirmed:true},panel)).result.applying).toBe(true);
  expect(w.local.desktopUpdatePending.version).toBe('3.3.0');expect(w.alarms['desktop-update-watch']).toBeTruthy();
  expect((await w.send({action:'search',source:'divar',topic:'کیف'},panel)).error).toContain('آپدیت');
  w.chrome.runtime.sendNativeMessage.mockResolvedValueOnce({result:{installedVersion:'3.3.0',ready:false,busy:true}} as any);w.listeners.alarm!({name:'desktop-update-watch'});await w.settle();expect(w.chrome.runtime.reload).not.toHaveBeenCalled();
  w.chrome.runtime.sendNativeMessage.mockResolvedValueOnce({result:{installedVersion:'3.3.0',ready:true,busy:false}} as any);w.listeners.alarm!({name:'desktop-update-watch'});await w.settle();expect(w.chrome.runtime.reload).toHaveBeenCalledOnce();expect(w.local.desktopUpdatePending.phase).toBe('reload');
});
it('reports an unavailable native host and clears the update lock on a pre-install failure',async()=>{
  const w=worker();w.chrome.runtime.sendNativeMessage.mockRejectedValueOnce(new Error('Specified native messaging host not found'));
  expect((await w.send({action:'update-apply',version:'3.3.0',confirmed:true},panel)).error).toContain('میزبان');expect(w.local.desktopUpdatePending).toBeUndefined();expect(w.chrome.runtime.reload).not.toHaveBeenCalled();
});
