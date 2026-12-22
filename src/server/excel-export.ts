import ExcelJS from 'exceljs';
import { safeJson } from '../shared/capture-data.js';
import { neutralizeFormula, safeHttpUrl } from '../shared/security.js';

export type ExportAd = {
  title:string;url:string;source:string;topic:string;city:string;region:string;price:string;description:string;phone:string|null;status:string;note:string;saved_at:string;
  category?:string;attributes?:string;images?:string;published_at?:string;search_url?:string;origin?:string;address?:string;website?:string;
  rating?:string;review_count?:number;opening_hours?:string;coordinates?:string;email?:string;social_links?:string;
  contact_source?:string;verified_at?:string;provenance?:string;
};

function safeDateValue(raw: string): Date | string {
  const parsed = raw ? new Date(raw) : null;
  return parsed && Number.isFinite(parsed.getTime()) ? parsed : '';
}

export async function adsWorkbook(ads: ExportAd[], title='آگهی‌ها', options?: { includeSummary?: boolean }):Promise<Buffer> {
  const book=new ExcelJS.Workbook();book.creator='Lead Radar Studio';book.created=new Date();
  const sheet=book.addWorksheet('آگهی‌ها',{views:[{state:'frozen',ySplit:1,rightToLeft:true}]});
  const fields:[keyof ExportAd,string,number][]=[['title','عنوان',40],['source','سایت',12],['topic','موضوع جست‌وجو',22],['city','شهر',16],['region','منطقه',20],['category','دسته‌بندی',32],['price','قیمت نمایان',25],['description','توضیحات کامل',65],['attributes','مشخصات آگهی',50],['phone','شمارهٔ ثبت‌شده',19],['url','لینک آگهی',45],['search_url','لینک جست‌وجو',45],['published_at','زمان و محل انتشار',30],['images','لینک تصاویر',45],['status','وضعیت پیگیری',16],['note','یادداشت',35],['saved_at','تاریخ ثبت',22]];
  if(ads.some(ad=>ad.origin))fields.push(['origin','بانک مبدأ',30]);
  if(ads.some(ad=>ad.address||ad.website||ad.provenance))fields.push(['address','آدرس کسب‌وکار',45],['website','وب‌سایت',40],['contact_source','روش ثبت تماس',30],['verified_at','زمان تأیید تماس',25],['provenance','سوابق منابع',65]);
  if(ads.some(ad=>ad.rating||ad.opening_hours||ad.coordinates||ad.email||ad.social_links)) {
    fields.push(['rating','امتیاز',12],['review_count','تعداد نظرات',14],['opening_hours','ساعات کاری',40],['coordinates','مختصات',24],['email','ایمیل',28],['social_links','شبکه‌های اجتماعی',36]);
  }
  sheet.columns=fields.map(([key,header,width])=>({key,header,width}));
  const sourceNames:Record<string,string>={divar:'دیوار',sheypoor:'شیپور','iran-tejarat':'ایران تجارت',niyazban:'نیازبان', 'google-maps':'گوگل مپ',neshan:'نشان',balad:'بلد',avval:'کتاب اول',generic:'سایت عمومی',manual:'ثبت دستی'};
  for(const ad of ads) {
    const attributes=safeJson(ad.attributes || '[]').map(v=>{const a=v as {label:string;value:string};return `${a.label}: ${a.value}`;}).join('\n');
    const provenance=safeJson(ad.provenance||'[]').map(value=>{const record=value as {source?:string;url?:string;observedAt?:string};return [sourceNames[record.source||'']||record.source,record.url,record.observedAt].filter(Boolean).join(' · ');}).join('\n');
    const row=sheet.addRow({
      ...ad,
      title: neutralizeFormula(ad.title),
      source: sourceNames[ad.source] || neutralizeFormula(ad.source),
      topic: neutralizeFormula(ad.topic),
      city: neutralizeFormula(ad.city),
      region: neutralizeFormula(ad.region),
      category: neutralizeFormula(ad.category),
      price: neutralizeFormula(ad.price),
      description: neutralizeFormula(ad.description),
      attributes: neutralizeFormula(attributes),
      phone: ad.phone ? neutralizeFormula(ad.phone) : null,
      note: neutralizeFormula(ad.note),
      address: neutralizeFormula(ad.address ?? ''),
      website: neutralizeFormula(ad.website ?? ''),
      email: neutralizeFormula(ad.email ?? ''),
      social_links: neutralizeFormula(ad.social_links ?? ''),
      opening_hours: neutralizeFormula(ad.opening_hours ?? ''),
      search_url: neutralizeFormula(ad.search_url ?? ''),
      provenance: neutralizeFormula(provenance),
      images: neutralizeFormula(safeJson(ad.images||'[]').join('\n')),
      saved_at: safeDateValue(ad.saved_at),
    });
    row.alignment={vertical:'top',wrapText:true};row.height=ads.length>100?44:70;row.font={name:'Tahoma',size:10};
    row.getCell('phone').numFmt='@';row.getCell('saved_at').numFmt='yyyy-mm-dd hh:mm';
    const validUrl = safeHttpUrl(ad.url);
    if (validUrl) {
      row.getCell('url').value={text:validUrl,hyperlink:validUrl};
      row.getCell('url').font={color:{argb:'FF156B8A'},underline:true,name:'Tahoma',size:10};
    } else {
      row.getCell('url').value = '';
    }
  }
  const header=sheet.getRow(1);header.font={name:'Tahoma',bold:true,color:{argb:'FFFFFFFF'},size:11};header.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF12384A'}};header.height=30;header.alignment={vertical:'middle',wrapText:true};
  sheet.autoFilter={from:{row:1,column:1},to:{row:Math.max(1,ads.length+1),column:fields.length}};

  if(options?.includeSummary) {
    const summary=book.addWorksheet('خلاصه گزارش',{views:[{rightToLeft:true}]});
    summary.columns=[{key:'metric',header:'شاخص گزارش',width:34},{key:'value',header:'مقدار',width:28}];
    const withPhone=ads.filter(ad=>Boolean(ad.phone?.trim()));
    const uniquePhones=new Set(withPhone.map(ad=>ad.phone!.trim())).size;
    summary.addRow({metric:'عنوان خروجی',value:title});
    summary.addRow({metric:'زمان تولید فایل',value:new Date().toLocaleString('fa-IR')});
    summary.addRow({metric:'تعداد کل ردیف‌ها',value:ads.length});
    summary.addRow({metric:'رکوردهای دارای شماره',value:withPhone.length});
    summary.addRow({metric:'شماره‌های یکتا',value:uniquePhones});
    const bySource=new Map<string,number>();
    for(const ad of ads){const label=sourceNames[ad.source]||ad.source;bySource.set(label,(bySource.get(label)||0)+1);}
    for(const [src,cnt] of [...bySource.entries()].sort((a,b)=>b[1]-a[1]))summary.addRow({metric:`منبع: ${src}`,value:cnt});
    const sHead=summary.getRow(1);sHead.font={name:'Tahoma',bold:true,color:{argb:'FFFFFFFF'},size:11};sHead.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF4F46E5'}};sHead.height=28;
    summary.eachRow((row,idx)=>{if(idx>1){row.font={name:'Tahoma',size:10};row.height=22;}});
  }

  book.title=title;return Buffer.from(await book.xlsx.writeBuffer());
}
