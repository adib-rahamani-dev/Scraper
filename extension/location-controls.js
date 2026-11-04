(() => {
  // Public, visible Divar location controls only. No internal endpoints or guessed district IDs.
  const norm=v=>String(v||'').normalize('NFKC').replace(/ي/g,'ی').replace(/ك/g,'ک').replace(/[\u200c\s]+/g,' ').trim();
  const visible=e=>Boolean(e&&e.getClientRects().length&&!e.closest('[hidden],[aria-hidden="true"]')&&getComputedStyle(e).visibility!=='hidden');
  const own=e=>e.closest('#lead-radar-extension,#lead-radar-floating-panel');
  const elements=(root,selector)=>[...root.querySelectorAll(selector)].filter(e=>visible(e)&&!own(e));
  const text=e=>norm(e?.innerText||e?.textContent);
  const label=e=>norm(e.getAttribute('aria-label')||[...(e.labels||[])].map(item=>item.innerText).join(' ')||e.closest('label')?.innerText);
  const button=(root,match)=>elements(root,'button,[role="button"]').find(e=>match(text(e))&&!e.disabled);
  const dialog=title=>elements(document,'[role="dialog"],dialog').find(e=>text(e).includes(title));
  const checkBlocked=()=>{if(globalThis.LeadRadarReader?.blocked())throw new Error('کپچا یا محدودیت سایت؛ فیلتر اعمال نشد. در همان برگه دستی حل کن و دوباره شروع کن.');};
  async function wait(get,message,timeout=12000){const until=Date.now()+timeout;while(Date.now()<until){checkBlocked();const value=get();if(value)return value;await new Promise(resolve=>setTimeout(resolve,200));}throw new Error(message);}
  function fill(input,value){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));}
  function checkbox(root,name){const matches=elements(root,'input[type="checkbox"],[role="checkbox"]').filter(e=>label(e)===norm(name));if(matches.length>1)throw new Error('چند محدوده با این نام وجود دارد؛ لینک فیلترشدهٔ دقیق سایت را وارد کن.');return matches[0];}
  async function apply(filters={}) {
    const result=()=>{if(filters.cityLabel)globalThis.LeadRadarLocationContext={url:location.href,city:String(filters.cityLabel).slice(0,100),region:String(filters.district||'').slice(0,80)};return {url:location.href};};
    if(!filters.selectCity&&!filters.district)return result();
    if(!/^(www\.)?divar\.ir$/.test(location.hostname)||!location.pathname.startsWith('/s/'))throw new Error('انتخاب خودکار محدوده فقط در جست‌وجوی دیوار انجام می‌شود.');
    checkBlocked();
    if(filters.selectCity){
      const cityButton=await wait(()=>elements(document,'[aria-label="منو اصلی"] button')[0],'دکمهٔ شهر دیوار پیدا نشد؛ لینک فیلترشده را وارد کن.');
      cityButton.click();
      const picker=await wait(()=>dialog('انتخاب شهر'),'انتخاب‌گر شهر باز نشد.');
      button(picker,t=>t==='حذف همه')?.click();
      const search=await wait(()=>elements(picker,'input').find(e=>/جستجو.*شهر/.test(e.placeholder||e.getAttribute('aria-label')||'')),'جست‌وجوی شهر پیدا نشد.');
      fill(search,filters.cityName);
      // Allow the native debounced search to replace the old province list.
      await new Promise(resolve=>setTimeout(resolve,700));
      const option=await wait(()=>checkbox(picker,filters.cityName),`شهر «${filters.cityName}» در انتخاب‌گر دیوار پیدا نشد؛ هیچ صفی شروع نشد.`);
      if(!option.checked&&option.getAttribute('aria-checked')!=='true')option.click();
      const before=location.href;
      (await wait(()=>button(picker,t=>t==='تأیید'),'تأیید شهر فعال نشد.')).click();
      await wait(()=>!visible(picker)&&location.href!==before&&!/^\/s\/iran(?:\/|$)/.test(location.pathname),'انتخاب شهر تأیید نشد؛ صف کل ایران شروع نمی‌شود.');
    }
    if(filters.district){
      const open=await wait(()=>button(document,t=>/^محله(?:\s|$)/.test(t)),'این شهر انتخاب‌گر محلهٔ قابل تشخیص ندارد؛ لینک فیلترشده را وارد کن.');
      open.click();const picker=await wait(()=>dialog('انتخاب محله'),'انتخاب‌گر محله باز نشد.');
      const search=await wait(()=>elements(picker,'input').find(e=>e.type!=='checkbox'),'جست‌وجوی محله پیدا نشد.');
      fill(search,filters.district);await new Promise(resolve=>setTimeout(resolve,700));
      const option=await wait(()=>checkbox(picker,filters.district),`محلهٔ «${filters.district}» پیدا نشد؛ هیچ صفی شروع نشد.`);
      if(!option.checked&&option.getAttribute('aria-checked')!=='true')option.click();
      const before=location.href;
      (await wait(()=>button(picker,t=>/^نمایش .+ آگهی$/.test(t)),'دکمهٔ اعمال محله فعال نشد.')).click();
      await wait(()=>!visible(picker)&&location.href!==before,'اعمال محله در آدرس سایت تأیید نشد؛ صف شروع نشد.');
    }
    return result();
  }
  globalThis.LeadRadarLocationControls={apply};
})();
