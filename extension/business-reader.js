(() => {
  const hosts={'google-maps':['google.com','www.google.com','maps.google.com'],neshan:['neshan.org'],balad:['balad.ir']};
  const digits=value=>String(value||'').replace(/[۰-۹]/g,c=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'');
  const text=element=>element?String(element.innerText||'').replace(/\s+/g,' ').trim():'';
  const visible=element=>Boolean(element&&element.isConnected&&!element.closest('[hidden],[aria-hidden="true"],#lead-radar-business-extension')&&getComputedStyle(element).display!=='none'&&getComputedStyle(element).visibility!=='hidden'&&element.getClientRects().length);
  const source=()=>Object.keys(hosts).find(key=>hosts[key].includes(location.hostname));
  function canonical(raw=location.href){
    const u=new URL(raw);const s=Object.keys(hosts).find(key=>hosts[key].includes(u.hostname));
    if(!s||u.protocol!=='https:'||u.username||u.password||u.port)throw new Error('صفحهٔ رسمی نقشه را باز کن.');
    if(s==='google-maps'){
      const identified=/^\d{5,30}$/.test(u.searchParams.get('cid')||'')||/^[A-Za-z0-9_-]{6,200}$/.test(u.searchParams.get('query_place_id')||'');
      if(!/^\/maps\/place\/[^/]+/.test(u.pathname)&&!(u.pathname.startsWith('/maps')&&identified))throw new Error('اول صفحهٔ یک کسب‌وکار را باز کن؛ ثبت از فهرست نتایج انجام نمی‌شود.');
      for(const key of [...u.searchParams.keys()])if(!['cid','query_place_id','api','query','data'].includes(key))u.searchParams.delete(key);
      u.hostname='www.google.com';u.searchParams.sort();
    }else if(!new RegExp(s==='neshan'?'^/maps/places/[^/]+(?:/[^/]+)?/?$':'^/p/[^/]+/?$').test(u.pathname))throw new Error('اول صفحهٔ یک کسب‌وکار را باز کن؛ ثبت از فهرست نتایج انجام نمی‌شود.');
    else u.search='';u.pathname=u.pathname.replace(/\/$/,'');u.hash='';return u.href;
  }
  function blocked(){
    if([...document.querySelectorAll('iframe[src*="recaptcha"],iframe[src*="captcha"],.g-recaptcha,.h-captcha,[data-captcha]')].some(visible))return true;
    return [...document.querySelectorAll('h1,h2,[role="dialog"],main>p,form')].filter(visible).some(node=>/کپچا|captcha|verify you are human|unusual traffic|تأیید امنیتی/i.test(text(node)));
  }
  function normalizePhone(value){
    let number=digits(value).replace(/^tel:/i,'').replace(/[\s()\-–]/g,'');
    if(/^\+98/.test(number))number='0'+number.slice(3);else if(/^0098/.test(number))number='0'+number.slice(4);
    return /^0[1-9]\d{9}$/.test(number)?number:'';
  }
  const excluded=node=>Boolean(node.closest('[itemprop="review"],.review,.reviews,[data-review],[data-reviews],.comments,[data-comment]'));
  function labeled(scope,names){
    const nodes=[...scope.querySelectorAll('button,[aria-label],dt,label,[data-contact-label]')].filter(node=>visible(node)&&!excluded(node));
    for(const node of nodes){
      const label=node.getAttribute('aria-label')||text(node);
      if(names.test(label)&&label.length<240){
        const value=label.replace(names,'').replace(/^[:：\s]+/,'').trim();if(value)return value;
        const row=node.closest('dl')?node.nextElementSibling:node.parentElement;
        if(row&&visible(row)&&text(row).length<260)return text(row).replace(names,'').replace(/^[:：\s]+/,'').trim();
      }
    }return '';
  }
  function read(){
    const url=canonical();if(blocked())throw new Error('کپچا یا تأیید امنیتی سایت؛ حل دستی لازم است.');
    const titles=[...document.querySelectorAll('h1')].filter(visible);
    if(titles.length!==1||text(titles[0]).length<2)throw new Error('نام یک کسب‌وکار مشخص پیدا نشد؛ جزئیات همان مکان را باز کن.');
    const title=text(titles[0]).slice(0,200);
    const scope=titles[0].closest('main,[role="main"],article,[data-place-detail]')||document.body;
    const phones=new Set();
    for(const node of scope.querySelectorAll('a[href^="tel:"]')){
      if(!visible(node)||excluded(node))continue;
      let raw;try{raw=decodeURIComponent(node.getAttribute('href'));}catch{continue;}
      const phone=normalizePhone(raw);if(phone)phones.add(phone);
    }
    // Accessible labels are displayed public contact controls, not hidden app state.
    for(const node of scope.querySelectorAll('button,[aria-label],dt,label,[data-contact-label]')){
      if(!visible(node)||excluded(node))continue;
      const label=node.getAttribute('aria-label')||text(node);
      if(!/^(?:phone|telephone|تلفن|شماره(?:ٔ)?\s*(?:تماس|تلفن))\s*[:：]?\s*/i.test(label))continue;
      let value=label.replace(/^(?:phone|telephone|تلفن|شماره(?:ٔ)?\s*(?:تماس|تلفن))\s*[:：]?\s*/i,'');
      if(!value){const row=node.tagName==='DT'?node.nextElementSibling:node.parentElement;if(row&&visible(row)&&text(row).length<160)value=text(row).replace(label,'');}
      const phone=normalizePhone(value);if(phone)phones.add(phone);
    }
    if(phones.size!==1)throw new Error(phones.size?'چند شمارهٔ عمومی نمایان است؛ برای جلوگیری از نسبت‌دادن اشتباه ثبت نشد.':'شمارهٔ تماس عمومی در جزئیات این کسب‌وکار نمایان نیست؛ شمارهٔ مخفی یا متن نظرات خوانده نمی‌شود.');
    const address=labeled(scope,/^(?:address|آدرس|نشانی)\s*[:：]?\s*/i).slice(0,600);
    const categoryNode=[...scope.querySelectorAll('[data-business-category],button[jsaction*="category"],button.DkEaL,[itemprop="servesCuisine"]')].find(visible);
    const category=text(categoryNode).slice(0,120);
    let website='';
    for(const anchor of scope.querySelectorAll('a[href]')){if(!visible(anchor)||excluded(anchor))continue;
      if(!/website|وب.?سایت|سایت|authority/i.test((anchor.getAttribute('aria-label')||'')+' '+text(anchor)+' '+(anchor.getAttribute('data-item-id')||'')))continue;
      try{const u=new URL(anchor.href);if(['https:','http:'].includes(u.protocol)&&!u.username&&!u.password&&!Object.values(hosts).flat().includes(u.hostname)){website=u.href;break;}}catch{}
    }
    return {source:source(),title,url,phone:[...phones][0],category,address,city:'',website,description:'',contactSource:'visible-public-business',confirmed:true};
  }
  globalThis.LeadRadarBusinessReader={read,canonical,source,blocked,normalizePhone};
})();
