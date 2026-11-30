const $ = id => document.getElementById(id);
const send = async (action, data = {}) => {
  const result = await chrome.runtime.sendMessage({ action, ...data });
  if (result.error) throw new Error(result.error);
  return result.result;
};
function notice(message) { $('status').textContent = message; }
$('installed-version').textContent = 'v' + chrome.runtime.getManifest().version;

async function locations() {
  try {
    const data = await send('locations'), form = $('search');
    for (const province of data.provinces) $('province').add(new Option(province.name, province.id));
    const update = () => {
      const before = form.elements.city.value;
      form.elements.city.replaceChildren(new Option('کل ایران', 'iran'));
      for (const city of data.cities.filter(city => !$('province').value || city.provinceId === $('province').value)) {
        form.elements.city.add(new Option(`${city.name} · ${city.province}`, `city:${city.id}`));
      }
      if ([...form.elements.city.options].some(option => option.value === before)) form.elements.city.value = before;
      form.elements.district.value = '';
    };
    $('province').onchange = update;
    update();
    const sourceChanged = () => {
      $('district-label').hidden = form.elements.source.value !== 'divar';
      if (form.elements.source.value !== 'divar') form.elements.district.value = '';
    };
    form.elements.source.onchange = sourceChanged;
    sourceChanged();
  } catch (error) {
    notice('دریافت فهرست شهرها ممکن نشد: ' + error.message);
  }
}
void locations();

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
      data.city = form.elements.city.selectedOptions[0].textContent.replace(' · ', '، ');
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
    try { await send(name); } catch (error) { notice(error.message); }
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

async function refresh() {
  const state = await chrome.storage.local.get([
    'captureJob', 'loginState-divar', 'loginState-sheypoor', 'searchError',
    'leadRadarToken', 'leadRadarEndpoint', 'manualNotifications',
    'lastContactAlert', 'configurationNotice', 'notificationError', 'rateLimitConfig'
  ]);
  const isConnected = Boolean(state.leadRadarToken && state.leadRadarEndpoint === 'http://127.0.0.1:4300');
  const card = $('connection-card');
  if (card) card.dataset.connected = String(isConnected);

  const job = state.captureJob;
  $('connection').textContent = isConnected
    ? 'متصل به پنل محلی و پل دسکتاپ'
    : 'اتصال تنظیم نشده؛ «تنظیم اتصال» را بزن.';

  const rateBadge = $('rate-badge');
  if (rateBadge) {
    const cfg = state.rateLimitConfig;
    if (cfg && typeof cfg.browserIntervalMs === 'number' && typeof cfg.hourlyBrowserLimit === 'number') {
      rateBadge.hidden = false;
      rateBadge.textContent = `${Math.round(cfg.browserIntervalMs / 1000).toLocaleString('fa-IR')}ث · ${Number(cfg.hourlyBrowserLimit).toLocaleString('fa-IR')}/س`;
    } else {
      rateBadge.hidden = true;
    }
  }

  $('progress').textContent = job
    ? `${job.source === 'divar' ? 'دیوار' : 'شیپور'} · ${job.topic} · ${job.processed}/${job.total}\n${job.message}`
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
void refresh();
