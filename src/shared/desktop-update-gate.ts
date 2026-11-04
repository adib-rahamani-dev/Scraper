import type {Express} from 'express';
import {writeFileSync} from 'node:fs';
export function installDesktopUpdateGate(app:Express,active:()=>number){
  let until=process.env.LEAD_RADAR_UPDATE_BOOT==='1'?Date.now()+300000:0;
  const authorized=(token:string|undefined)=>Boolean(process.env.LEAD_RADAR_CONTROL_TOKEN&&token===process.env.LEAD_RADAR_CONTROL_TOKEN);
  app.post('/api/desktop/update-prepare',(req,res)=>{
    if(!authorized(req.get('x-desktop-token')))return res.status(403).json({error:'Not authorized'});
    if(active())return res.status(409).json({error:'ابتدا اجراهای فعال یا منتظر اقدام را تمام یا لغو کن؛ آپدیت وسط صف انجام نمی‌شود.'});
    until=Date.now()+300000;res.json({ready:true,runtimeId:process.env.LEAD_RADAR_RUNTIME_ID});
  });
  app.post('/api/desktop/update-unlock',(req,res)=>{if(!authorized(req.get('x-desktop-token')))return res.status(403).json({error:'Not authorized'});until=0;res.json({ok:true});});
  app.post('/api/desktop/update-commit',(req,res)=>{
    if(!authorized(req.get('x-desktop-token'))||!process.env.LEAD_RADAR_UPDATE_SIGNAL||until<Date.now())return res.status(403).json({error:'Update is not prepared'});
    if(active())return res.status(409).json({error:'اجرای تازه شروع شده؛ آپدیت متوقف شد.'});
    writeFileSync(process.env.LEAD_RADAR_UPDATE_SIGNAL,process.env.LEAD_RADAR_CONTROL_TOKEN!);res.json({ready:true});
  });
  app.use('/api',(req,res,next)=>{if(Date.now()<until&&!['GET','HEAD'].includes(req.method)&&req.path!=='/desktop/shutdown')return res.status(409).json({error:'به‌روزرسانی در حال اعمال است؛ پس از آماده‌شدن پنل دوباره تلاش کن.'});next();});
}
