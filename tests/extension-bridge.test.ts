import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {expect,it,vi} from 'vitest';
function bridge(reply:unknown,error?:string){
  let listener:Function=()=>{};const window={addEventListener:(_type:string,fn:Function)=>{listener=fn;},postMessage:vi.fn()};
  const sendMessage=vi.fn(async(_message:unknown)=>{if(error)throw new Error(error);return reply;});
  runInNewContext(readFileSync('extension/panel-bridge.js','utf8'),{window,location:{origin:'http://127.0.0.1:4300'},chrome:{runtime:{sendMessage}}});
  return {window,sendMessage,send:(data:unknown)=>listener({source:window,origin:'http://127.0.0.1:4300',data})};
}
it('does not turn an empty worker response into a successful panel connection',async()=>{
  const b=bridge(undefined);await b.send({type:'lead-radar-command',id:'1',action:'status'});expect(b.window.postMessage.mock.calls[0]?.[0].error).toContain('پاسخ معتبر');
});
it('reports an invalidated message channel as a recoverable reload error',async()=>{
  const b=bridge(undefined,'A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received');await b.send({type:'lead-radar-command',id:'1',action:'status'});expect(b.window.postMessage.mock.calls[0]?.[0].error).toContain('EXTENSION_RELOAD');
});
it('keeps the approved command authoritative over an action hidden inside the payload',async()=>{
  const b=bridge({result:{connected:true}});await b.send({type:'lead-radar-command',id:'1',action:'status',payload:{action:'contact'}});expect(b.sendMessage.mock.calls[0]?.[0]).toMatchObject({action:'status'});
});
