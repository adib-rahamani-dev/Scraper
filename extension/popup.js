const $ = id => document.getElementById(id);
const SOURCE_LABELS = { divar: 'دیوار', sheypoor: 'شیپور', 'google-maps': 'گوگل مپ', neshan: 'نشان', balad: 'بلد', avval: 'کتاب اول' };
const send = async (action, data = {}) => {
  const result = await chrome.runtime.sendMessage({ action, ...data });
  if (result?.error) throw new Error(result.error);
  return result?.result;
};
function notice(message) { const el = $('status'); if (el) el.textContent = message; }
$('installed-version').textContent = 'v' + chrome.runtime.getManifest().version;

let locationsLoaded = false;
async function locations(silent = false) {
  try {
    const data = await send('locations'), form = $('search');
    if (!data?.provinces || !form) return;
    locationsLoaded = true;
    const prov = $('province');
    if (prov && prov.options.length <= 1) {
      for (const province of data.provinces) prov.add(new Option(province.name, province.id));
    }
    const update = () => {
      const before = form.elements.city.value;
      form.elements.city.replaceChildren(new Option('کل ایران', 'iran'));
      for (const city of data.cities.filter(city => !$('province').value || city.provinceId === $('province').value)) {
        form.elements.city.add(new Option(`${city.name} · ${city.province}`, `city:${city.id}`));
      }
      if ([...form.elements.city.options].some(option => option.value === before)) form.elements.city.value = before;
      form.elements.district.value = '';
    };
    if (prov) prov.onchange = update;
    update();
    const sourceChanged = () => {
      const districtLabel = $('district-label');
      if (districtLabel) districtLabel.hidden = form.elements.source.value !== 'divar';
      if (form.elements.source.value !== 'divar') form.elements.district.value = '';
    };
    form.elements.source.onchange = sourceChanged;
    sourceChanged();
  } catch (error) {
    if (!silent) notice('دریافت فهرست شهرها ممکن نشد: ' + error.message);
  }
}
void locations(true);

$('check-login').onclick = async () => {
  const button = $('check-login');
  button.disabled = true;
  try {
    const result = await send('login-status');
    $('session-status').textContent = result.sites.map(site => `${site.source === 'divar' ? 'دیوار' : 'شیپور'}: ${site.message}`).join('\n');
  } catch (error) {
    $('session-status').textContent = error.message;
  } finally {
    button.disabled = false;
  }
};

for (const name of ['login', 'search']) {
  $(name).onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    const button = form.querySelector('button');
    button.disabled = true;
    if (name === 'search' && ['google-maps', 'neshan', 'balad', 'avval'].includes(data.source) && data.city !== 'iran') {
      const rawCity = (form.elements.city.selectedOptions[0]?.textContent || '').trim();
      const parts = rawCity.split(' · ').map(s => s.trim()).filter(Boolean);
      data.city = parts.length === 2 && parts[0] === parts[1] ? parts[0] : parts.join('، ');
    }
    try {
      const result = await send(name, data);
      if (name === 'login') form.elements.phone.value = '';
      notice(name === 'login' ? 'فرم سایت باز می‌شود؛ کد را در سایت وارد کن.' : result?.message || 'جست‌وجو شروع شد؛ پیشرفت در افزونه و پنل نمایش داده می‌شود.');
    } catch (error) {
      notice(error.message);
    } finally {
      button.disabled = false;
    }
  };
}

for (const name of ['options', 'dashboard', 'stop', 'resume', 'focus-contact']) {
  $(name).onclick = async () => {
    const btn = $(name);
    if (btn) btn.disabled = true;
    try { await send(name); } catch (error) { notice(error.message); }
    finally { if (btn) btn.disabled = false; }
  };
}

$('enable-notifications').onclick = async () => {
  try {
    const enabled = await chrome.permissions.request({ permissions: ['notifications'] });
    await chrome.storage.local.set({ manualNotifications: enabled });
    $('notification-state').textContent = enabled
      ? 'هشدار دسکتاپ فعال شد. برای صدا، هشدار پنل را هم فعال کن.'
      : 'اجازه داده نشد؛ پیام و نشان ! در افزونه همچنان فعال‌اند.';
  } catch (error) {
    notice(error.message);
  }
};

async function applySpeed(intervalSec, hourlyLimit, maxAds) {
  const payload = {
    browserIntervalMs: Math.max(1000, Math.min(60000, Math.round(Number(intervalSec) * 1000) || 10000)),
    hourlyBrowserLimit: Math.max(5, Math.min(500, Math.round(Number(hourlyLimit)) || 60)),
    maxBrowserAds: Math.max(1, Math.min(100, Math.round(Number(maxAds)) || 30)),
  };
  await send('configure-rate-limit', { rateLimit: payload });
  notice(`سرعت روی ${Math.round(payload.browserIntervalMs / 1000)} ثانیه · سقف ${payload.hourlyBrowserLimit} در ساعت تنظیم شد.`);
}

const captureActiveBtn = $('capture-active');
if (captureActiveBtn) {
  captureActiveBtn.onclick = async () => {
    captureActiveBtn.disabled = true;
    try {
      const form = $('search');
      const limit = Number(form?.elements?.limit?.value) || 20;
      const res = await send('capture-active-tab', { limit });
      const label = SOURCE_LABELS[res?.source] || res?.source || '';
      if (res?.mode === 'search-batch') {
        notice(`✅ ${res.saved || 0} آگهی تازه و ${res.duplicate || 0} تکراری از ${label} ثبت شد.`);
      } else {
        notice(`✅ تماس و اطلاعات صفحهٔ ${label} در بانک محلی ثبت شد.`);
      }
    } catch (error) {
      notice(error.message);
    } finally {
      captureActiveBtn.disabled = false;
    }
  };
}

const toggleAutoAd = $('toggle-auto-ad');
if (toggleAutoAd) {
  toggleAutoAd.onchange = async () => {
    await chrome.storage.local.set({ autoCaptureContact: toggleAutoAd.checked });
    notice(toggleAutoAd.checked ? 'ثبت خودکار تماس آگهی روشن شد.' : 'ثبت خودکار تماس آگهی خاموش شد.');
  };
}

const toggleAutoMap = $('toggle-auto-map');
if (toggleAutoMap) {
  toggleAutoMap.onchange = async () => {
    await chrome.storage.local.set({ autoSaveMap: toggleAutoMap.checked });
    notice(toggleAutoMap.checked ? 'ثبت خودکار مکان نقشه روشن شد.' : 'ثبت خودکار مکان نقشه خاموش شد.');
  };
}

const manualContactForm = $('manual-contact');
if (manualContactForm) {
  manualContactForm.onsubmit = async event => {
    event.preventDefault();
    const button = manualContactForm.querySelector('button');
    if (button) button.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(manualContactForm));
      const res = await send('manual-contact', { payload: data });
      manualContactForm.reset();
      notice(res?.duplicate ? `شماره ${res.phone} از قبل موجود بود و به‌روز شد.` : `✅ شماره ${res?.phone || ''} با نام «${res?.title || ''}» ثبت شد.`);
    } catch (error) {
      notice(error.message);
    } finally {
      if (button) button.disabled = false;
    }
  };
}

const speedForm = $('speed-form');
if (speedForm) {
  speedForm.onsubmit = async event => {
    event.preventDefault();
    const button = speedForm.querySelector('button');
    if (button) button.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(speedForm));
      await applySpeed(data.intervalSec, data.hourlyLimit, data.maxAds);
    } catch (error) {
      notice(error.message);
    } finally {
      if (button) button.disabled = false;
    }
  };
}

const resetCooldownBtn = $('reset-cooldown');
if (resetCooldownBtn) {
  resetCooldownBtn.onclick = async () => {
    resetCooldownBtn.disabled = true;
    try {
      await send('reset-rate-limit');
      notice('✅ تایمر انتظار و سهمیهٔ ساعتی مرورگر ریست شد.');
    } catch (error) {
      notice(error.message);
    } finally {
      resetCooldownBtn.disabled = false;
    }
  };
}

if (typeof document.querySelectorAll === 'function') {
  for (const btn of document.querySelectorAll('.speed-preset')) {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await applySpeed(btn.dataset.interval, btn.dataset.hourly, btn.dataset.max);
      } catch (error) {
        notice(error.message);
      } finally {
        btn.disabled = false;
      }
    });
  }
}

async function refresh() {
  const state = await chrome.storage.local.get([
    'captureJob', 'loginState-divar', 'loginState-sheypoor', 'searchError',
    'leadRadarToken', 'leadRadarEndpoint', 'manualNotifications',
    'lastContactAlert', 'configurationNotice', 'notificationError', 'rateLimitConfig',
    'autoCaptureContact', 'autoSaveMap'
  ]);
  const isConnected = Boolean(state.leadRadarToken && state.leadRadarEndpoint === 'http://127.0.0.1:4300');
  const card = $('connection-card');
  if (card) card.dataset.connected = String(isConnected);
  if (isConnected && !locationsLoaded) void locations(true);

  const job = state.captureJob;
  $('connection').textContent = isConnected
    ? 'متصل به پنل محلی و پل دسکتاپ'
    : 'اتصال تنظیم نشده؛ «تنظیم اتصال» را بزن.';

  if (toggleAutoAd) toggleAutoAd.checked = state.autoCaptureContact !== false;
  if (toggleAutoMap) toggleAutoMap.checked = state.autoSaveMap === true;

  const rateBadge = $('rate-badge');
  const cfg = state.rateLimitConfig;
  if (rateBadge) {
    if (cfg && typeof cfg.browserIntervalMs === 'number' && typeof cfg.hourlyBrowserLimit === 'number') {
      rateBadge.hidden = false;
      rateBadge.textContent = `${Math.round(cfg.browserIntervalMs / 1000).toLocaleString('fa-IR')}ث · ${Number(cfg.hourlyBrowserLimit).toLocaleString('fa-IR')}/س`;
    } else {
      rateBadge.hidden = true;
    }
  }
  if (speedForm && cfg && typeof cfg.browserIntervalMs === 'number') {
    const sec = Math.round(cfg.browserIntervalMs / 1000);
    if (document.activeElement !== speedForm.elements.intervalSec) speedForm.elements.intervalSec.value = String(sec);
    if (document.activeElement !== speedForm.elements.hourlyLimit && cfg.hourlyBrowserLimit) speedForm.elements.hourlyLimit.value = String(cfg.hourlyBrowserLimit);
    if (document.activeElement !== speedForm.elements.maxAds && cfg.maxBrowserAds) speedForm.elements.maxAds.value = String(cfg.maxBrowserAds);
    if (typeof document.querySelectorAll === 'function') {
      for (const btn of document.querySelectorAll('.speed-preset')) {
        btn.classList.toggle('active', Number(btn.dataset.interval) === sec && Number(btn.dataset.hourly) === Number(cfg.hourlyBrowserLimit));
      }
    }
  }

  $('progress').textContent = job
    ? `${SOURCE_LABELS[job.source] || job.source || 'سایت'} · ${job.topic || 'جست‌وجو'} · ${job.processed}/${job.total}\n${job.message}`
    : 'هنوز صفی آغاز نشده است.';
  $('run-progress').hidden = !job;
  $('run-progress').max = Math.max(1, Number(job?.total) || 1);
  $('run-progress').value = Math.max(0, Number(job?.processed) || 0);
  $('resume').hidden = job?.status !== 'paused' || job.destinationRetired === true;
  $('stop').hidden = !['running', 'paused'].includes(job?.status);
  $('login-state').textContent = ['divar', 'sheypoor']
    .map(s => state[`loginState-${s}`] ? `${s === 'divar' ? 'دیوار' : 'شیپور'}: ${state[`loginState-${s}`].message}` : '')
    .filter(Boolean)
    .join('\n');
  $('focus-contact').hidden = !state.lastContactAlert;
  if (state.manualNotifications) $('notification-state').textContent = 'هشدار دسکتاپ فعال است · صدای پنل جداگانه فعال می‌شود.';
  if (state.notificationError) $('notification-state').textContent = state.notificationError;
  if (state.searchError) notice(state.searchError);
  else if (state.configurationNotice) notice(state.configurationNotice);
  else if (state.lastContactAlert) notice(state.lastContactAlert.message);
}

chrome.storage.onChanged.addListener(() => void refresh());
void send('connection-status').catch(() => {});
void refresh();
