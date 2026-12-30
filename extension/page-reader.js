(() => {
  const clean = (v, max = 300) => String(v || '').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
  const labelText=v=>clean(v,100).replace(/[\u064b-\u065f\u0670]/g,'').replace(/ي/g,'ی').replace(/ك/g,'ک').replace(/[:：]$/,'').trim();
  const digits = v => String(v || '').replace(/[۰-۹]/g, c => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/[٠-٩]/g, c => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)));
  const redact = v => String(v || '').replace(/(?<![0-9۰-۹٠-٩])(?:(?:\+98|0098|0|۰)?[9۹٩][0-9۰-۹٠-٩](?:[\s\-().]*[0-9۰-۹٠-٩]){8}|[0۰٠][1-8۱-۸١-٨][0-9۰-۹٠-٩](?:[\s\-().]*[0-9۰-۹٠-٩]){8})(?![0-9۰-۹٠-٩])/g, '[شماره حذف شد]');
  const visible = e => Boolean(e && e.getClientRects().length && !e.closest('[hidden],[aria-hidden="true"]') && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none');
  const text = (e, max = 300) => visible(e) ? clean(e.innerText, max) : '';
  const first = (root, selectors, max) => [...root.querySelectorAll(selectors)].map(e => text(e, max)).find(Boolean) || '';
  function source() { return /^(www\.)?divar\.ir$/.test(location.hostname) ? 'divar' : /^(www\.)?sheypoor\.com$/.test(location.hostname) ? 'sheypoor' : null; }
  function url(raw) {
    try { const u = new URL(raw, location.href); if (u.protocol !== 'https:' || u.username || u.password || u.port || !/^\/v\/[^/]+/.test(u.pathname) || u.hostname.replace(/^www\./,'') !== location.hostname.replace(/^www\./,'')) return null; u.search=''; u.hash=''; return u.href; } catch { return null; }
  }
  const cities = {iran:'کل ایران',tehran:'تهران',qazvin:'قزوین',karaj:'کرج',mashhad:'مشهد',isfahan:'اصفهان',shiraz:'شیراز',tabriz:'تبریز',qom:'قم',rasht:'رشت',ahvaz:'اهواز',urmia:'ارومیه',hamedan:'همدان',kerman:'کرمان',yazd:'یزد',arak:'اراک',sari:'ساری',babol:'بابل',amol:'آمل',ardabil:'اردبیل',gorgan:'گرگان','bandar-abbas':'بندرعباس',zahedan:'زاهدان',sanandaj:'سنندج',khorramabad:'خرم‌آباد',bushehr:'بوشهر',shahrekord:'شهرکرد',ilam:'ایلام',birjand:'بیرجند',bojnurd:'بجنورد',semnan:'سمنان',zanjan:'زنجان',yasuj:'یاسوج',kashan:'کاشان'};
  const provinceNames = new Set(['تهران','اصفهان','فارس','خراسان رضوی','البرز','آذربایجان شرقی','آذربایجان غربی','خوزستان','گیلان','مازندران','گلستان','قم','قزوین','همدان','کرمان','یزد','مرکزی','اردبیل','کرمانشاه','کردستان','لرستان','بوشهر','هرمزگان','زنجان','سمنان','سیستان و بلوچستان','خراسان جنوبی','خراسان شمالی','چهارمحال و بختیاری','کهگیلویه و بویراحمد','ایلام']);
  function context() {
    const u = new URL(location.href); const slug = u.pathname.match(/^\/s\/([^/]+)/)?.[1];
    const chosen=globalThis.LeadRadarLocationContext;
    return { topic: clean(u.searchParams.get('q'),80), city: chosen?.url===u.href?clean(chosen.city,100):cities[slug] || clean(slug,80), region:chosen?.url===u.href?clean(chosen.region,80):'', searchUrl:u.href };
  }
  const SELECTOR_VERSION = '2026.12.v1';
  function search(limit = 100) {
    if (!source() || !location.pathname.startsWith('/s/')) throw new Error('صفحهٔ نتایج جست‌وجو را باز کن.');
    const items=[]; const seen=new Set(); const max=Math.max(1,Math.min(100,Number(limit)||100));
    const ctx=context();
    let anchors = [...document.querySelectorAll('a[href*="/v/"]')];
    let selectorTier = anchors.length ? 'primary' : 'none';
    if (!anchors.length) {
      anchors = [...document.querySelectorAll('article a[href*="/v/"], [data-testid*="post-card"] a, [data-testid*="ad-card"] a')];
      if (anchors.length) selectorTier = 'fallback';
    }
    for (const anchor of anchors) {
      if (!visible(anchor) || anchor.closest('[aria-label*="ویترین"],[data-testid*="featured"]')) continue;
      const link=url(anchor.href); if (!link || seen.has(link)) continue;
      const card=anchor.closest('article,li,[data-testid*="ad"],[class*="card"],[class*="Card"]') || anchor;
      const heading=anchor.querySelector('h2,h3,.kt-post-card__title,[data-testid*="title"],[class*="title"]') || card.querySelector('h2,h3,[data-testid*="title"],[class*="title"]');
      let title=redact(text(heading,240)) || redact(clean(anchor.getAttribute('title') || anchor.getAttribute('aria-label') || anchor.querySelector('img[alt]')?.getAttribute('alt'), 240));
      const lines=(card.innerText || anchor.innerText || '').split('\n').map(v=>clean(v,400)).filter(Boolean);
      if (!title) title = redact(lines.find(l => l.length >= 4 && !/تومان|ریال|لحظاتی|دقایقی|ساعت|روز پیش/.test(l)) || '');
      if (!title) continue;
      const price=lines.find(v=>/تومان|ریال|توافقی|رایگان|^رهن:|^اجاره:/.test(v) || /^[۰-۹0-9]{1,3}(?:[,٬][۰-۹0-9]{3})+$/.test(v)) || '';
      const timeLoc=lines.find(v=>/پیش\s+در\s+|پیش[،,]|لحظاتی پیش/.test(v)) || '';
      items.push({source:source(),url:link,title,...ctx,price:clean(redact(price),200),published_at:clean(timeLoc,120),description:'',category:'',attributes:[],images:[],}); seen.add(link);
      if(items.length >= max) break;
    }
    if(!items.length) throw new Error('کارت آگهی بارگذاری نشده است. پس از نمایش نتایج دوباره تلاش کن.');
    return {source:source(),context:ctx,items,selectorVersion:SELECTOR_VERSION,selectorTier};
  }
  function blocked(extraScope) {
    if ([...document.querySelectorAll('iframe[src*="captcha"],iframe[src*="challenge"],.g-recaptcha,.h-captcha,[data-captcha]')].some(visible)) return true;
    const challengeRx = /کپچا|تعداد درخواست.*زیاد|دسترسی.*محدود|access denied|verify you are human|too many requests|unusual traffic/i;
    if (challengeRx.test(document.title || '')) return true;
    const descSelector = '.kt-description-row,[data-testid="post-description"],[itemprop="description"],#lead-radar-extension,#lead-radar-floating-panel';
    const dynamicChallengeNodes = [...document.querySelectorAll('[role="dialog"],[role="alert"],[class*="captcha"],[class*="challenge"],.post-actions,[class*="contact"]')]
      .filter(node => visible(node) && !node.closest(descSelector));
    if (dynamicChallengeNodes.some(node => challengeRx.test(text(node, 400)))) return true;
    if (extraScope && visible(extraScope) && !extraScope.closest(descSelector) && challengeRx.test(text(extraScope, 600))) return true;
    // Only inspect page-level headings when no normal listing or ad heading is present
    const hasAdContent = Boolean(document.querySelector('main h1, article h1, a[href*="/v/"]'));
    if (hasAdContent) return false;
    return [...document.querySelectorAll('h1,h2,p')].filter(node => visible(node) && !node.closest(descSelector)).some(node => challengeRx.test(text(node, 400)));
  }
  function contactPhones() {
    if(!url(location.href)) throw new Error('ابتدا صفحهٔ یک آگهی را باز کن.');
    const parts=[];const add=node=>{if(!visible(node)||node.closest('#lead-radar-extension,#lead-radar-floating-panel,.kt-description-row,[data-testid="post-description"],[itemprop="description"]'))return;const value=clean(node.innerText||node.textContent,3000);if(value)parts.push(value);};
    for(const node of document.querySelectorAll('[role="dialog"],.post-actions,[class*="contact-info"],[class*="contact-modal"],[class*="post-contact"],[data-testid*="contact"]'))add(node);
    for(const link of document.querySelectorAll('a[href^="tel:"]'))if(visible(link)&&!link.closest('.kt-description-row,[data-testid="post-description"],[itemprop="description"]')){try{parts.push(decodeURIComponent(link.getAttribute('href')||''));}catch{parts.push(link.getAttribute('href')||'');}}
    if(source()==='sheypoor'){
      for(const node of document.querySelectorAll('span.text-main.cursor-pointer.text-heading-4-bolder, button, [role="button"], span[class*="cursor-pointer"]')){
        if(!visible(node)||node.closest('#lead-radar-extension,#lead-radar-floating-panel,.kt-description-row,[data-testid="post-description"]'))continue;
        if(node.closest('[itemprop="description"]')&&!node.matches('span.text-main.cursor-pointer.text-heading-4-bolder'))continue;
        const raw=digits(text(node,80)).replace(/^تماس\s*با\s*/,'').replace(/[\s\-().]/g,'');
        if(/^0[1-9]\d{9}$/.test(raw))parts.push(raw);
      }
    }
    for(const label of document.querySelectorAll('span,dt,label,div,p,strong')) {
      if(!visible(label)||!/^(شماره موبایل|شماره همراه|شماره تماس(?:\s*ت[اأ]یید[\s‌]*شده)?|تلفن تماس|تلفن|mobile number|phone number)$/i.test(labelText(label.textContent)))continue;
      let row=label.parentElement;
      for(let level=0;row&&level<3;level++,row=row.parentElement){if(row.matches('main,body,[role="main"]')||row.querySelector('h1,h2'))break;add(row);if(/(?:\+98|0098|0|۰)[9۹]/.test(clean(row.innerText,500)))break;}
    }
    const phones=new Set();
    for(const part of parts)for(const match of digits(clean(part,3000)).matchAll(/(?<!\d)(?:(?:\+98|0098|98|0)?9\d(?:[\s\-().]*\d){8}|(?:\+98|0098|98|0)[1-8]\d(?:[\s\-().]*\d){8})(?!\d)/g)){
      const num=match[0].replace(/\D/g,'');const phone=num.startsWith('0098')?'0'+num.slice(4):num.startsWith('98')?'0'+num.slice(2):num.startsWith('9')?'0'+num:num;
      if(/^0[1-9]\d{9}$/.test(phone))phones.add(phone);
    }
    return [...phones];
  }
  function contactHidden(){
    return [...document.querySelectorAll('span,p')].some(node=>visible(node)&&!node.closest('#lead-radar-extension,.kt-description-row,[data-testid="post-description"],[itemprop="description"]')&&/^شماره(?:[ٔی]\s*)?(?:\s*تماس)?\s*مخفی(?:\s*شده است|\s*شده)?\.?$/.test(labelText(node.textContent)));
  }
  async function revealContact({confirmed,basis,expectedUrl,timeout=8000}={}) {
    if(confirmed!==true||!['direct-consent','public-business'].includes(basis))throw new Error('تأیید و مبنای مجاز ثبت تماس همین آگهی لازم است.');
    const original=url(location.href);
    if(!source()||!original||url(expectedUrl)!==original)throw new Error('برگه با آگهی انتخاب‌شده تطابق ندارد.');
    const assertReady=(extraScope)=>{
      if(url(location.href)!==original)throw new Error('آدرس آگهی تغییر کرد؛ ثبت تماس انجام نشد.');
      if(blocked(extraScope))throw new Error('کپچا یا محدودیت نمایش داده شد؛ آن را در سایت دستی حل کن و دوباره همین دکمه را بزن.');
      if(contactHidden())throw new Error('آگهی‌گذار شماره را مخفی کرده است؛ این آگهی شمارهٔ قابل نمایش ندارد و فقط از چت سایت می‌توان پیگیری کرد.');
      if(source()==='divar'&&[...document.querySelectorAll('.post-actions')].some(node=>/شماره مخفی شده است/.test(text(node.parentElement,3000))))throw new Error('آگهی‌گذار شماره را مخفی کرده است؛ این آگهی فقط امکان چت دارد و شماره‌ای برای ثبت وجود ندارد.');
      if([...document.querySelectorAll('[role="dialog"] input[type="tel"], form[action*="login"] input[type="tel"], form[action*="auth"] input[type="tel"], input[autocomplete="one-time-code"],input[name="otp"],input[name="username"]')].some(visible))throw new Error('ورود یا کد تأیید در سایت لازم است؛ شماره ثبت نشد.');
    };
    assertReady();
    let numbers=contactPhones();
    if(numbers.length>1)throw new Error('چند شماره نمایان است؛ برای جلوگیری از ثبت اشتباه چیزی ذخیره نشد.');
    if(numbers.length===1)return numbers[0];
    const deadline=Date.now()+Math.min(8000,Math.max(200,Number(timeout)||8000));
    const findControls=()=>{
      let candidates=[...document.querySelectorAll('button,[role="button"],a')].filter(node=>visible(node)&&!node.disabled&&node.getAttribute('aria-disabled')!=='true'&&!node.closest('#lead-radar-extension,#lead-radar-floating-panel')&&(!node.matches('a')||!node.getAttribute('href')||node.getAttribute('href').startsWith('#'))&&/^(اطلاعات\s*تماس|نمایش\s*(?:اطلاعات\s*تماس|شماره(?:\s*تماس)?)|تماس\s*با\s*(?:فروشنده|آگهی[\s‌]*دهنده)|شماره\s*تماس|تماس)$/.test(labelText(node.innerText||node.getAttribute('aria-label'))));
      if(!candidates.length&&source()==='sheypoor')candidates=[...document.querySelectorAll('span')].filter(node=>visible(node)&&!node.closest('#lead-radar-extension,#lead-radar-floating-panel')&&/^09\d{2}[Xx*×]{3}\d{4}\s*\(نمایش\s*کامل\)$/.test(digits(labelText(node.innerText))));
      if(!candidates.length&&source()==='sheypoor')candidates=[...document.querySelectorAll('button,[role="button"]')].filter(node=>{
        if(!visible(node)||node.disabled||node.getAttribute('aria-disabled')==='true'||node.closest('#lead-radar-extension,#lead-radar-floating-panel'))return false;
        const label=digits(labelText(node.innerText||node.getAttribute('aria-label')));
        const masked=label.replace(/^تماس\s*با\s*/,'').replace(/\s/g,'');
        return /^تماس\s*با\s*/.test(label)&&/^0[1-9][0-9Xx*×]{9}$/.test(masked)&&/[Xx*×]/.test(masked);
      });
      return candidates;
    };
    let candidates=findControls();
    while(!candidates.length&&Date.now()<deadline){
      assertReady();
      numbers=contactPhones();
      if(numbers.length>1)throw new Error('چند شماره نمایان است؛ چیزی ذخیره نشد.');
      if(numbers.length===1)return numbers[0];
      await new Promise(resolve=>setTimeout(resolve,150));
      candidates=findControls();
    }
    assertReady();
    if(candidates.length!==1)throw new Error(candidates.length?'چند دکمهٔ تماس نمایان است؛ بخش تماس را خودت در سایت باز کن.':'دکمهٔ اطلاعات تماس شناخته نشد؛ صفحهٔ سایت را بررسی کن و دوباره ثبت تماس را بزن.');
    const contactScope = candidates[0].parentElement;
    candidates[0].click();
    while(Date.now()<deadline){
      assertReady(contactScope);numbers=contactPhones();
      if(numbers.length>1)throw new Error('چند شماره نمایان است؛ چیزی ذخیره نشد.');
      if(numbers.length===1)return numbers[0];
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    throw new Error('شماره نمایان نشد؛ پیام سایت را بررسی کن. هیچ شماره‌ای ثبت نشد.');
  }
  function readJsonLd(){
    const info={title:'',description:'',price:'',images:[],category:''};
    for(const el of document.querySelectorAll('script[type="application/ld+json"]')){
      try{
        const raw=JSON.parse(el.textContent||'');
        const roots=Array.isArray(raw)?raw:[raw];
        const list=[];
        for(const r of roots){
          if(!r||typeof r!=='object')continue;
          if(Array.isArray(r['@graph']))list.push(...r['@graph']);
          else list.push(r);
        }
        for(const item of list){
          if(!item||typeof item!=='object')continue;
          if(!info.title&&typeof item.name==='string')info.title=clean(redact(item.name),240);
          if(!info.description&&typeof item.description==='string')info.description=redact(item.description).trim().slice(0,10000);
          if(!info.category&&typeof item.category==='string')info.category=clean(item.category,120);
          const offer=Array.isArray(item.offers)?item.offers[0]:item.offers;
          if(!info.price&&offer&&typeof offer==='object'&&offer.price){
            const cur=offer.priceCurrency==='IRR'?'ریال':offer.priceCurrency==='IRT'?'تومان':(offer.priceCurrency||'تومان');
            info.price=clean(String(offer.price)+' '+cur,100);
          }
          if(Array.isArray(item.image)){
            for(const src of item.image){if(typeof src==='string'&&/^https:\/\//.test(src))info.images.push(src);}
          }else if(typeof item.image==='string'&&/^https:\/\//.test(item.image)){
            info.images.push(item.image);
          }
        }
      }catch{}
    }
    return info;
  }
  function detail(extra = {}) {
    if(blocked()) throw new Error('کپچا یا محدودیت دسترسی سایت؛ اجرا متوقف شد. در همان برگه دستی بررسی کن.');
    const link=url(location.href); if(!link) throw new Error('این صفحه یک آگهی معتبر نیست.');
    const s=source();
    const ld=readJsonLd();
    const title=redact(first(document,'main h1, h1',240)) || ld.title; if(!title) throw new Error('عنوان آگهی هنوز بارگذاری نشده است.');
    const attributes=[]; const keys=new Set();
    const add=(label,value)=>{label=clean(label,100);value=clean(redact(value),500);if(label && value && label!==value && !keys.has(label)){attributes.push({label,value});keys.add(label);}};
    for(const row of document.querySelectorAll('.kt-unexpandable-row,.kt-group-row-item,.kt-score-row,dl')) {
      if(!visible(row)) continue;
      if(row.tagName==='DL'){
        for(const dt of row.querySelectorAll('dt')){
          const dd=dt.nextElementSibling;
          if(dd&&dd.tagName==='DD')add(text(dt,100),text(dd,500));
        }
        continue;
      }
      const label=first(row,'.kt-unexpandable-row__title,.kt-group-row-item__title,.kt-score-row__title,dt',100);
      const value=first(row,'.kt-unexpandable-row__value,.kt-unexpandable-row__action,.kt-group-row-item__value,.kt-group-row-item__subtitle,.kt-score-row__score,dd',500);
      add(label,value);
    }
    if(s==='sheypoor') {
      for(const h of document.querySelectorAll('main h3')) {
        const row=h.parentElement; if(!visible(h) || /مشابه|امنیت|گزارش/.test(text(h))) continue;
        if(row?.children.length <= 4) add(text(h),[...row.children].filter(e=>e!==h).map(e=>text(e,500)).filter(Boolean).join(' '));
      }
      for(const row of document.querySelectorAll('[data-testid*="attribute"],[class*="attribute-item"],[class*="detail-row"]')) {
        if(!visible(row)||row.children.length<2) continue;
        add(text(row.children[0],100),text(row.children[1],500));
      }
    }
    let description='';
    const headings=[...document.querySelectorAll('h2,h3,span')].filter(e=>visible(e) && /^توضیحات[:：]?$/.test(clean(e.innerText)));
    for(const heading of headings) {
      if(s==='divar') {
        const row=heading.closest('.kt-title-row');
        let scope=row;
        for(let level=0;scope && level<3;level++,scope=scope.parentElement) {
          let next=scope.nextElementSibling;
          for(let i=0;next && i<3;i++,next=next.nextElementSibling) {
            const target=next.matches('.kt-description-row') ? next : next.querySelector('.kt-description-row');
            if(visible(target)) { description=target.innerText;break; }
          }
          if(description.trim())break;
        }
      } else {
        const siblings=[...heading.parentElement.children].filter(e=>e!==heading && visible(e));
        description=siblings.map(e=>e.innerText).filter(Boolean).join('\n');
      }
      if(description.trim()) break;
    }
    if(!description) description=first(document,'[data-testid="post-description"],[data-test-id="description"],[itemprop="description"]',10000) || ld.description;
    description=redact(description).replace(/\r/g,'').replace(/\n{3,}/g,'\n\n').trim().slice(0,10000);
    const price=attributes.find(a=>a.label==='قیمت' || a.label==='قیمت کل')?.value || (s==='sheypoor' ? (first(document,'main [data-testid*="price"], [itemprop="price"]',200) || ld.price) : ld.price);
    const breadcrumbs=[...new Set([...document.querySelectorAll('[aria-label="breadcrumb"] a,[data-testid="breadcrumbs"] a,.kt-breadcrumbs a,[class*="breadcrumb"] a')].map(e=>text(e,100)).filter(Boolean))];
    const locationText=s==='divar' ? first(document,'.kt-info-row__title',240) : [...document.querySelectorAll('main div,main span,main p')].filter(e=>e.children.length===0 && visible(e)).map(e=>text(e,240)).find(v=>/پیش[،,]|لحظاتی پیش[،,]|دقایقی پیش\s+در|ساعت پیش\s+در|روز پیش\s+در/.test(v)) || '';
    const area=(locationText.split(/\s+در\s+|پیش[،,]\s*/).at(-1)?.split(/[،,]/).map(v=>clean(v,80)).filter(Boolean)) || [];
    let city=''; let region='';
    if(s==='sheypoor'){
      if(area.length>=3){city=area[1]||'';region=area.slice(2).join('، ');}
      else if(area.length===2){
        if(provinceNames.has(area[0]) && !['تهران','اصفهان','کرمان','همدان','یزد','قم','قزوین','اردبیل','زنجان','سمنان','ایلام','کرمانشاه','بوشهر'].includes(area[0])){
          city=area[1]||'';
        }else{
          city=area[0]||'';region=area[1]||'';
        }
      }else if(area.length===1){city=area[0]||'';}
      if(!city && breadcrumbs.length>=2)city=breadcrumbs[1]||'';
    }else{
      city=area[0]||'';
      region=area.length>1?area.slice(1).join('، '):'';
    }
    const domImages=[...document.querySelectorAll(s==='divar'?'img.kt-image-block__image,img[class*="post-image"],img[class*="carousel"]':'img[alt^="slider-img"],[class*="gallery"] img,[class*="swiper"] img,main article img[src*="sheypoor"]')].filter(visible).map(e=>e.currentSrc || e.src);
    const images=[...new Set([...domImages,...ld.images].filter(v=>/^https:\/\//.test(v)&&!v.includes('mapimage.divarcdn.com')))].slice(0,30);
    const category=(s==='divar' ? breadcrumbs.slice(0,3).join(' / ') : breadcrumbs.slice(2,4).join(' / ')) || ld.category;
    return {source:s,url:link,title,topic:clean(extra.topic,80),city:city||clean(extra.city,80),region:region||clean(extra.region,80),price:clean(redact(price),200),description,category,attributes:attributes.slice(0,60),images,published_at:locationText,searchUrl:extra.searchUrl||'',captured_at:new Date().toISOString(),selectorVersion:SELECTOR_VERSION};
  }
  async function ready(kind='detail', timeout=15000) {
    const start=Date.now(); let previous=''; let stableSince=Date.now();let lastError='';
    while(Date.now()-start<timeout) {
      if(blocked()) throw new Error('کپچا یا محدودیت دسترسی سایت؛ در همان برگه دستی حل کن.');
      try { const result=kind==='search'?search():detail(); const signature=JSON.stringify(result.title?{title:result.title,description:result.description,attributes:result.attributes}:result.items.map(i=>i.url));
        if(signature!==previous){previous=signature;stableSince=Date.now();}
        const descriptionPending=kind==='detail'&&!result.description&&Date.now()-start<3500&&[...document.querySelectorAll('h2,h3,span')].some(e=>visible(e)&&/^توضیحات[:：]?$/.test(clean(e.innerText)));
        if(Date.now()-stableSince>=800 && !descriptionPending && (kind==='search'||result.description||result.attributes.length&&Date.now()-start>2000||Date.now()-start>5000)) return result;
      } catch(error) { lastError=error.message;if(blocked()) throw error; }
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    throw new Error(kind==='search'?(lastError||'نتایج جست‌وجو بارگذاری نشد؛ برگهٔ واقعی سایت را بررسی کن.'):'آگهی به‌طور کامل بارگذاری نشد یا حذف شده است؛ دادهٔ ناقص ثبت نشد.');
  }
  function contactDiagnostics() {
    if(!url(location.href))throw new Error('ابتدا صفحهٔ یک آگهی را باز کن.');
    const controls=[...document.querySelectorAll('button,[role="button"],a,span')].filter(node=>visible(node)&&!node.closest('#lead-radar-extension,#lead-radar-floating-panel')&&/تماس|نمایش کامل|شماره|ورود|تأیید|تایید/.test(labelText(node.innerText||node.getAttribute('aria-label')))&&clean(node.innerText,1000).length<150).slice(0,30).map(node=>({tag:node.tagName,label:redact(text(node,150)),className:clean(node.className,150),parentTag:node.parentElement?.tagName,parentClass:clean(node.parentElement?.className,150),parentText:redact(text(node.parentElement,500))}));
    const notices=[...document.querySelectorAll('[role="alert"],[role="dialog"]')].filter(visible).map(node=>redact(text(node,800))).slice(0,5);
    const contactArea=[...document.querySelectorAll('.post-actions')].filter(visible).map(node=>redact(text(node.parentElement,3000))).slice(0,2);
    const numberNodes=[...document.querySelectorAll('span,a,button')].filter(node=>visible(node)&&!node.closest('#lead-radar-extension,#lead-radar-floating-panel')&&/^0[1-9]\d{9}$/.test(digits(labelText(node.innerText)).replace(/[\s\-().]/g,''))).slice(0,10).map(node=>({tag:node.tagName,className:clean(node.className,150),parentTag:node.parentElement?.tagName,parentClass:clean(node.parentElement?.className,150),hasTel:node.getAttribute('href')?.startsWith('tel:')||false}));
    return {controls,notices,contactArea,numberNodes};
  }
  globalThis.LeadRadarReader={search,detail,context,ready,blocked,visible,text,digits,redact,contactPhones,contactHidden,revealContact,contactDiagnostics};
})();
