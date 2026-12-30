(() => {
  const hosts={'google-maps':['google.com','www.google.com','maps.google.com'],neshan:['neshan.org','www.neshan.org'],balad:['balad.ir','www.balad.ir'],avval:['avval.ir','www.avval.ir']};
  const digits=value=>String(value||'').replace(/[۰-۹]/g,c=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'');
  const text=element=>element?String(element.innerText||'').replace(/\s+/g,' ').trim():'';
  const visible=element=>Boolean(element&&element.isConnected&&!element.closest('[hidden],[aria-hidden="true"],#lead-radar-business-extension')&&getComputedStyle(element).display!=='none'&&getComputedStyle(element).visibility!=='hidden'&&element.getClientRects().length);
  const source=()=>Object.keys(hosts).find(key=>hosts[key].includes(location.hostname));
  function canonical(raw=location.href){
    const u=new URL(raw);const s=Object.keys(hosts).find(key=>hosts[key].includes(u.hostname));
    if(!s||u.protocol!=='https:'||u.username||u.password||u.port)throw new Error('صفحهٔ رسمی نقشه را باز کن.');
    if(s==='google-maps'){
      const identified=/^\d{5,30}$/.test(u.searchParams.get('cid')||'')||/^[A-Za-z0-9_-]{6,200}$/.test(u.searchParams.get('query_place_id')||'');
      if(!/^\/maps\/place\/[^/]+/.test(u.pathname)&&!((u.pathname.startsWith('/maps')||u.hostname==='maps.google.com')&&identified))throw new Error('اول صفحهٔ یک کسب‌وکار را باز کن؛ ثبت از فهرست نتایج انجام نمی‌شود.');
      for(const key of [...u.searchParams.keys()])if(!['cid','query_place_id','api','query','data'].includes(key))u.searchParams.delete(key);
      u.hostname='www.google.com';u.searchParams.sort();
    }else if(s==='avval'){
      if(!u.pathname||u.pathname==='/'||/^\/search(?:\/|$)/i.test(u.pathname))throw new Error('اول صفحهٔ یک کسب‌وکار را باز کن؛ ثبت از فهرست نتایج انجام نمی‌شود.');
      u.hostname='avval.ir';u.search='';
    }else if(!new RegExp(s==='neshan'?'^/maps/places/[^/]+(?:/[^/]+)?/?$':'^/p/[^/]+/?$').test(u.pathname))throw new Error('اول صفحهٔ یک کسب‌وکار را باز کن؛ ثبت از فهرست نتایج انجام نمی‌شود.');
    else{u.hostname=s==='neshan'?'neshan.org':'balad.ir';u.search='';}
    u.pathname=u.pathname.replace(/\/$/,'');u.hash='';return u.href;
  }
  function blocked(){
    if([...document.querySelectorAll('iframe[src*="recaptcha"],iframe[src*="captcha"],.g-recaptcha,.h-captcha,[data-captcha]')].some(visible))return true;
    return [...document.querySelectorAll('h1,h2,[role="dialog"],main>p,form')].filter(visible).some(node=>/کپچا|captcha|verify you are human|unusual traffic|تأیید امنیتی/i.test(text(node)));
  }
  function normalizePhone(value){
    let number=digits(value).replace(/^tel:/i,'').replace(/[\s().\-–—]/g,'');
    if(/^\+98/.test(number))number='0'+number.slice(3);else if(/^0098/.test(number))number='0'+number.slice(4);
    else if(/^98\d{10}$/.test(number))number='0'+number.slice(2);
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
  function resolvePlaceTitle(){
    const mainRoot=document.querySelector('[role="main"]');
    if(mainRoot&&visible(mainRoot)){
      const mainTitles=[...mainRoot.querySelectorAll('h1')].filter(visible);
      if(mainTitles.length===1&&text(mainTitles[0]).length>=2)return mainTitles[0];
      if(mainTitles.length>1)throw new Error('نام یک کسب‌وکار مشخص پیدا نشد؛ جزئیات همان مکان را باز کن.');
    }
    const titles=[...document.querySelectorAll('h1')].filter(visible);
    if(titles.length!==1||text(titles[0]).length<2)throw new Error('نام یک کسب‌وکار مشخص پیدا نشد؛ جزئیات همان مکان را باز کن.');
    return titles[0];
  }
  function read(){
    const url=canonical();if(blocked())throw new Error('کپچا یا تأیید امنیتی سایت؛ حل دستی لازم است.');
    const titleNode=resolvePlaceTitle();
    const title=text(titleNode).slice(0,200);
    const scope=titleNode.closest('[role="main"],main,article,[data-place-detail]')||document.body;
    const phones=new Set();
    for(const node of scope.querySelectorAll('a[href^="tel:"]')){
      if(!visible(node)||excluded(node))continue;
      let raw;try{raw=decodeURIComponent(node.getAttribute('href'));}catch{continue;}
      const phone=normalizePhone(raw);if(phone)phones.add(phone);
    }
    // Accessible labels and visible phone action rows (never hidden data-item-id values).
    for(const node of scope.querySelectorAll('button,[aria-label],dt,label,[data-contact-label]')){
      if(!visible(node)||excluded(node))continue;
      const label=node.getAttribute('aria-label')||text(node);
      const itemId=node.getAttribute('data-item-id')||'';
      const tooltip=node.getAttribute('data-tooltip')||'';
      if(/^(?:phone|telephone|تلفن(?:\s*ثابت|\s*همراه)?|شماره(?:ٔ)?\s*(?:تماس|تلفن|موبایل|همراه))\s*[:：]?\s*/i.test(label)){
        let value=label.replace(/^(?:phone|telephone|تلفن(?:\s*ثابت|\s*همراه)?|شماره(?:ٔ)?\s*(?:تماس|تلفن|موبایل|همراه))\s*[:：]?\s*/i,'');
        if(!value){const row=node.tagName==='DT'?node.nextElementSibling:node.parentElement;if(row&&visible(row)&&text(row).length<160)value=text(row).replace(label,'');}
        const phone=normalizePhone(value);if(phone)phones.add(phone);
      }else if(itemId.startsWith('phone')||/copy phone|کپی.*شماره|شماره تلفن/i.test(label+' '+tooltip)){
        const visibleText=text(node.querySelector('.Io6YTe')||node);
        const phone=normalizePhone(visibleText);if(phone)phones.add(phone);
      }
    }
    if(phones.size!==1)throw new Error(phones.size?'چند شمارهٔ عمومی نمایان است؛ برای جلوگیری از ثبت اشتباه ثبت نشد.':'شمارهٔ تماس عمومی در جزئیات این کسب‌وکار نمایان نیست؛ شمارهٔ مخفی یا متن نظرات خوانده نمی‌شود.');
    let address=labeled(scope,/^(?:address|آدرس|نشانی)\s*[:：]?\s*/i).slice(0,600);
    if(!address){
      const addrNode=[...scope.querySelectorAll('[data-item-id="address"] .Io6YTe,[itemprop="streetAddress"],[itemprop="address"]')].find(visible);
      if(addrNode)address=text(addrNode).slice(0,600);
    }
    const categoryNode=[...scope.querySelectorAll('[data-business-category],button[jsaction*="category"],button.DkEaL,[itemprop="servesCuisine"],[class*="category"]')].find(visible);
    const category=text(categoryNode).slice(0,120);
    let website='';
    let email='';
    const socials=new Set();
    for(const anchor of scope.querySelectorAll('a[href]')){
      if(!visible(anchor)||excluded(anchor))continue;
      if(anchor.href.startsWith('mailto:')&&!email){email=anchor.href.slice(7).split('?')[0].trim().slice(0,160);continue;}
      if(/instagram\.com\/|t\.me\//i.test(anchor.href)){socials.add(anchor.href.slice(0,180));continue;}
      if(website)continue;
      if(!/website|وب.?سایت|سایت|authority/i.test((anchor.getAttribute('aria-label')||'')+' '+text(anchor)+' '+(anchor.getAttribute('data-item-id')||'')))continue;
      try{const u=new URL(anchor.href);if(['https:','http:'].includes(u.protocol)&&!u.username&&!u.password&&!Object.values(hosts).flat().includes(u.hostname)){website=u.href;}}catch{}
    }
    if(!website){
      const webNode=[...scope.querySelectorAll('a[data-item-id="authority"], [data-item-id="authority"] .Io6YTe')].find(visible);
      let webHref=webNode?.getAttribute('href')||'';
      if(/^https:\/\/(?:www\.)?google\.com\/url\?/i.test(webHref)){
        try{const unwrapped=new URL(webHref).searchParams.get('q')||'';if(/^https?:\/\//i.test(unwrapped))webHref=unwrapped;}catch{}
      }
      if(/^https?:\/\//.test(webHref))website=webHref;
    }
    let rating=''; let reviewCount=0;
    const rawVisible=e=>Boolean(e&&e.isConnected&&!excluded(e)&&getComputedStyle(e).display!=='none'&&getComputedStyle(e).visibility!=='hidden'&&e.getClientRects().length);
    const ratingEl=[...scope.querySelectorAll('.F7nice [aria-hidden="true"], span.ceNzKf[aria-label], [role="img"][aria-label*="ستاره"], [role="img"][aria-label*="star" i]')].find(rawVisible);
    if(ratingEl){
      const rawRating=digits(ratingEl.getAttribute('aria-label')||ratingEl.innerText||ratingEl.textContent||'').match(/([1-5](?:[.,]\d)?)/)?.[1];
      if(rawRating)rating=rawRating.replace(',','.');
    }
    const reviewEl=[...scope.querySelectorAll('.F7nice span[aria-label*="نظر"], .F7nice span[aria-label*="review" i]')].find(visible);
    if(reviewEl){
      const n=digits(reviewEl.getAttribute('aria-label')||text(reviewEl)).replace(/[^\d]/g,'');
      if(n)reviewCount=Number(n)||0;
    }
    const hoursNode=[...scope.querySelectorAll('[data-item-id="oh"], [aria-label*="ساعات" i], [aria-label*="Hours" i]')].find(visible);
    const openingHours=hoursNode?text(hoursNode).slice(0,300):'';
    // Prefer exact Google Maps pin coordinates (!3d<lat>!4d<lng>) over viewport center (@lat,lng)
    const pinMatch=location.href.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
    const coordMatch=pinMatch||location.href.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    const coordinates=coordMatch?`${coordMatch[1]}, ${coordMatch[2]}`:'';
    return {
      source:source(),title,url,phone:[...phones][0],category,address,city:'',website,description:'',
      rating,reviewCount,openingHours,coordinates,email,socialLinks:[...socials].join(' | '),
      contactSource:'visible-public-business',confirmed:true,selectorVersion:'2026.12.v1',
    };
  }
  function scanSearchResults(limit=50){
    const s=source();
    if(!s)throw new Error('صفحهٔ رسمی نقشه یا کتاب اول را باز کن.');
    const items=[]; const seen=new Set();
    const max=Math.max(1,Math.min(100,Number(limit)||50));
    const selector=s==='google-maps'?'div[role="feed"] a[href*="/maps/place/"], a.hfpxzc':s==='neshan'?'a[href*="/maps/places/"]':s==='balad'?'a[href*="/p/"]':'article a[href], .result a[href]';
    const fallbackSelector=s==='google-maps'?'[role="article"] a[href*="/maps/place/"], .Nv2PK a':s==='neshan'?'[class*="result"] a[href*="/maps/places/"]':s==='balad'?'[class*="card"] a[href*="/p/"]':'main a[href]';
    let anchors=[...document.querySelectorAll(selector)];
    let selectorTier=anchors.length?'primary':'none';
    if(!anchors.length){
      anchors=[...document.querySelectorAll(fallbackSelector)];
      if(anchors.length)selectorTier='fallback';
    }
    for(const anchor of anchors){
      if(!visible(anchor))continue;
      let link;
      try{link=canonical(anchor.href);}catch{continue;}
      if(seen.has(link))continue;
      const card=anchor.closest('[role="article"],article,li,[class*="card"],[class*="result"],.Nv2PK')||anchor;
      const title=text(anchor.getAttribute('aria-label')?{innerText:anchor.getAttribute('aria-label')}:(card.querySelector('h2,h3,.qBF1Pd,[class*="title"]')||anchor)).slice(0,200);
      if(!title||title.length<2)continue;
      seen.add(link);
      const cardText=text(card);
      const phoneMatch=digits(cardText).match(/(?:\+98|0098|0)[1-9]\d(?:[\s\-().]*\d){8}/);
      const visiblePhone=phoneMatch?normalizePhone(phoneMatch[0]):'';
      const rating=digits(card.querySelector('.MW4etd,[aria-label*="ستاره"],[aria-label*="stars" i]')?.textContent||'').match(/[1-5](?:\.\d)?/)?.[0]||'';
      items.push({source:s,url:link,title,rating,visiblePhone});
      if(items.length>=max)break;
    }
    return {source:s,items,selectorVersion:'2026.12.v1',selectorTier};
  }
  globalThis.LeadRadarBusinessReader={read,canonical,source,blocked,normalizePhone,scanSearchResults,selectorVersion:'2026.12.v1'};
})();
