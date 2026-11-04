export type PausedCaptureRun = {id:string;source:string;status:string;message:string;processed?:number;total?:number;index?:number;pausedAt?:string;updated_at?:string;resumable?:boolean;kind?:'queue'|'contact';url?:string};
export function captureSourceLabel(source:string){return ({divar:'دیوار',sheypoor:'شیپور','google-maps':'گوگل مپ',neshan:'نشان',balad:'بلد'} as Record<string,string>)[source]||source;}
export function pausedCaptureRuns(runs:PausedCaptureRun[]) {return runs.filter(run=>run.status==='paused');}
export function captureAlertKey(run:PausedCaptureRun) {return `${run.id}:${run.pausedAt||run.updated_at||`${run.index??run.processed??0}:${run.message}`}`;}
export function captureAlertText(run:PausedCaptureRun) {
  const site=captureSourceLabel(run.source);
  if(run.kind==='contact')return `${site} برای نمایش تماس به اقدام تو نیاز دارد؛ چالش را در همان برگه حل کن و سپس ثبت تماس همان آگهی را دوباره بزن. هیچ کلیک تماس خودکار تکرار نمی‌شود.`;
  const cursor=run.index??run.processed??0;
  return `${site} منتظر اقدام توست؛ ${cursor} از ${run.total??'؟'} آگهی بررسی شده. صف حفظ شده؛ سایت را بررسی و پس از حل دستی، ادامه را بزن.`;
}
