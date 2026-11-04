(() => {
  const panel=document.createElement('section');panel.className='update-card';
  const status=document.createElement('div');status.setAttribute('role','status');status.textContent='در حال بررسی نسخهٔ افزونه…';
  const link=document.createElement('a');link.textContent='دانلود نسخهٔ جدید';link.target='_blank';link.rel='noreferrer';link.style.display='none';
  const button=document.createElement('button');button.type='button';button.textContent='بررسی به‌روزرسانی';
  panel.append(status,link,button);document.body.append(panel);
  const valid=info=>info&&/^\d+(?:\.\d+){1,3}$/.test(info.version)&&/^[a-f0-9]{64}$/.test(info.build);
  const check=async()=>{
    button.disabled=true;link.style.display='none';
    try{
      const endpoint='http://127.0.0.1:4300';
      const read=async(url)=>{const response=await fetch(url,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(5000)});if(!response.ok)throw new Error('نسخه قابل بررسی نیست.');return response.json();};
      const [installed,latest]=await Promise.all([read(chrome.runtime.getURL('build-info.json')),read(endpoint+'/lead-radar-extension.json')]);
      if(!valid(installed)||!valid(latest))throw new Error('اطلاعات نسخه نامعتبر است.');
      if(installed.build===latest.build){status.textContent=`نسخهٔ ${installed.version} به‌روز است.`;return;}
      status.textContent=`نسخهٔ ${latest.version} آماده است: دانلود، جایگزینی پوشه، Reload و تازه‌کردن صفحات. نصب بستهٔ دستی خودکار نیست.`;
      link.href=endpoint+'/lead-radar-extension.zip?build='+latest.build;link.style.display='block';
    }catch(error){status.textContent='بررسی به‌روزرسانی انجام نشد؛ '+(error.message||'اتصال را بررسی کن.');}
    finally{button.disabled=false;}
  };
  button.textContent='آپدیت اپ و افزونه';
  button.addEventListener('click',async()=>{
    button.disabled=true;try{
      const send=async(action,extra={})=>{const response=await chrome.runtime.sendMessage({action,...extra});if(!response||response.error)throw new Error(response?.error||'افزونه پاسخ نداد.');return response.result;};
      status.textContent='بررسی انتشار امضاشده؛ آپدیت به پایان صف‌ها نیاز دارد و برگه‌های رادار تازه می‌شوند…';
      const next=await send('update-check');if(!next.available){status.textContent='آخرین نسخهٔ منتشرشده نصب است.';return;}
      status.textContent='در حال دریافت، اعتبارسنجی و اعمال نسخهٔ '+next.version+'…';
      const result=await send('update-apply',{version:next.version,confirmed:true});status.textContent=result.applying?'بسته تأیید شد؛ برنامه و افزونه خودکار راه‌اندازی مجدد می‌شوند.':'آخرین نسخه نصب است.';
    }catch(error){status.textContent=error.message;}finally{button.disabled=false;}
  });void check();
})();
