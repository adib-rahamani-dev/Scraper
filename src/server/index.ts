import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import type { BuiltInSourceId, Lead, SourceId } from '../shared/types.js';
import { attachExtensionWebSocket, getBridgeSnapshot, isBridgeActionAllowed, sendBridgeCommand } from './extension-bridge.js';
import { cancelRun, getCrawlerTelemetry, runNow, startRun } from './crawler.js';
import { bulkUpdateLeadsStatus, db, createCampaign, createProject, createRun, dashboard, deleteLeadsByIds, getCampaign, getGooglePlacesApiKey, getProject, getRateLimitConfig, getRun, googlePlacesStatus, listCampaigns, listLeads, listProjects, listRuns, persistDatabase, saveGooglePlacesApiKey, saveRateLimitConfig, updateLeadNote, updateLeadStatus } from './db.js';
import { validatePublicUrl } from './policy.js';
import { buildSourceSearchUrl, normalizeCity, normalizeTopic, sourceCatalog, sourceSearchPlan } from './source-catalog.js';
import { iranCities, provinces } from '../shared/iran-geography.js';
import { bulkUpdateCapturedAds, capturedCsv, deleteCapturedAdsByIds, extensionTokenStatus, importCapturedAds, issueExtensionToken, listCapturedAds, revokeExtensionTokens, saveCapturedBatch, saveCapturedContact, updateCapturedAd, validExtensionToken } from './cloud-capture.js';
import { createCaptureRun, listCaptureRuns, updateCaptureRun } from '../shared/capture-data.js';
import { adsWorkbook, type ExportAd } from './excel-export.js';
import { combineExportAds,companionExportAds } from './combined-export.js';
import {clearLeadBank,restoreLeadBank} from '../shared/lead-cleanup.js';
import { refreshDatabase } from './db.js';
import { updateRun, setProjectStatus } from './db.js';
import { dataResetStatus, resetData, restoreData } from '../shared/data-reset.js';
import { exportPhoneOnly } from '../shared/export-filter.js';
import { deleteHistory, restoreHistory, historyCounts, type HistoryTable } from '../shared/history.js';
import { ensureBusinessContactSchema, enrichBusinessLeads, saveBusinessContact, listBusinessContacts, businessContactExportAds } from './business-intake.js';
import { searchGooglePlaces } from './google-places.js';
import { databaseBackup } from './local-backup.js';
import { filterExportLeads } from './lead-query.js';
import { installDesktopUpdateGate } from '../shared/desktop-update-gate.js';
import { setConfiguredBrowserInterval, setConfiguredHourlyLimit, setConfiguredMaxBrowserAds, setConfiguredSourceIntervals } from '../shared/browser-rate-limit.js';

function applyRuntimeRateLimits(config: ReturnType<typeof getRateLimitConfig>) {
  setConfiguredBrowserInterval(config.browserIntervalMs);
  setConfiguredMaxBrowserAds(config.maxBrowserAds);
  setConfiguredHourlyLimit(config.hourlyBrowserLimit);
  const perSource: Record<string, number | undefined> = {};
  for (const [key, val] of Object.entries(config.perSourceLimits ?? {})) perSource[key] = val.intervalMs;
  setConfiguredSourceIntervals(perSource);
}

const app = express();
let stopDesktop=()=>{};
const port = Number(process.env.PORT ?? 4300);
const companionBase='http://127.0.0.1:'+Number(process.env.COMPANION_PORT??4311);
const isVercel = false;
ensureBusinessContactSchema(db);
applyRuntimeRateLimits(getRateLimitConfig());

app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: ['http://127.0.0.1:5173', 'http://localhost:5173', 'http://127.0.0.1:4300', 'http://localhost:4300'] }));
app.use(express.json({ limit: '2mb' }));
let databaseQueue=Promise.resolve();
app.use('/api',async(request,response,next)=>{
  if(!isVercel||request.path==='/health'||request.path==='/auth/login')return next();
  const previous=databaseQueue;let release!:()=>void;
  databaseQueue=new Promise<void>(resolve=>{release=resolve;});await previous;
  let released=false;const done=()=>{if(!released){released=true;release();}};
  response.once('finish',done);response.once('close',done);
  try{await refreshDatabase();if(response.destroyed){done();return;}next();}catch{response.status(503).json({error:'پایگاه ابری فعلاً در دسترس نیست؛ دادهٔ خالی جایگزین آن نشده است.'});}
});

app.get('/api/health', (_request, response) => response.json({ ok: true, service: 'lead-radar', runtimeId:process.env.LEAD_RADAR_RUNTIME_ID||'development', time: new Date().toISOString() }));
app.post('/api/desktop/shutdown',(request,response)=>{
  if(!process.env.LEAD_RADAR_CONTROL_TOKEN||request.get('x-desktop-token')!==process.env.LEAD_RADAR_CONTROL_TOKEN)return response.status(403).json({error:'Not authorized'});
  response.once('finish',()=>stopDesktop());response.json({ok:true});
});
installDesktopUpdateGate(app,()=>dataResetStatus(db,'main').active);

const passwordHash = process.env.APP_PASSWORD_SHA256;
const sessionSecret = process.env.APP_SESSION_SECRET;
const authConfigured = Boolean(passwordHash && sessionSecret);
const sessionCookie = 'lead_radar_session';
const sessionLifetime = 7 * 24 * 60 * 60 * 1000;

function equalHex(left: string, right: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(left) || !/^[0-9a-f]{64}$/i.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
}

function isAuthenticated(request: express.Request): boolean {
  if (!authConfigured) return !isVercel;
  const raw = request.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${sessionCookie}=`))?.slice(sessionCookie.length + 1);
  if (!raw) return false;
  const [expiresText, signature] = raw.split('.');
  const expires = Number(expiresText);
  if (!expiresText || !signature || !Number.isSafeInteger(expires) || expires <= Date.now()) return false;
  const expected = createHmac('sha256', sessionSecret!).update(expiresText).digest('hex');
  return equalHex(signature, expected);
}

const failedLoginAttempts = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(ip: string): boolean {
  const config = getRateLimitConfig();
  const now = Date.now();
  const entry = failedLoginAttempts.get(ip);
  if (!entry) return true;
  if (now > entry.resetAt) {
    failedLoginAttempts.delete(ip);
    return true;
  }
  return entry.count < config.maxLoginAttempts;
}

function recordFailedAttempt(ip: string): void {
  const config = getRateLimitConfig();
  const now = Date.now();
  const entry = failedLoginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    failedLoginAttempts.set(ip, { count: 1, resetAt: now + config.lockoutMinutes * 60 * 1000 });
  } else {
    entry.count++;
  }
}

function clearFailedAttempts(ip: string): void {
  failedLoginAttempts.delete(ip);
}

app.post('/api/auth/login', (request, response) => {
  const ip = request.ip || 'local';
  if (!checkRateLimit(ip)) {
    return response.status(429).json({ error: 'تعداد تلاش‌های ناموفق بیش از حد مجاز است. لطفاً ۵ دقیقه دیگر دوباره تلاش کنید.' });
  }
  if (!authConfigured) return response.status(isVercel ? 503 : 200).json(isVercel ? { error: 'ورود مدیریتی هنوز تنظیم نشده است.' } : { ok: true });
  const submittedHash = createHash('sha256').update(String(request.body?.password ?? '')).digest('hex');
  if (!equalHex(submittedHash, passwordHash!)) {
    recordFailedAttempt(ip);
    return response.status(401).json({ error: 'رمز ورود نادرست است.' });
  }
  clearFailedAttempts(ip);
  const expires = Date.now() + sessionLifetime;
  const signature = createHmac('sha256', sessionSecret!).update(String(expires)).digest('hex');
  response.cookie(sessionCookie, `${expires}.${signature}`, { httpOnly: true, secure: isVercel, sameSite: 'strict', maxAge: sessionLifetime, path: '/' });
  response.json({ ok: true });
});

app.use('/api/extension', (request, response, next) => {
  if (!validExtensionToken(request.headers.authorization)) return response.status(401).json({ error: 'کلید افزونه معتبر نیست یا منقضی شده است.' });
  next();
});
app.get('/api/extension/ping', (_request, response) => response.json({ ok: true, rateLimit: getRateLimitConfig() }));
app.get('/api/extension/rate-limit', (_request, response) => response.json(getRateLimitConfig()));
app.get('/api/extension/locations', (_request,response)=>response.json({provinces,cities:iranCities}));
app.post('/api/extension/search-plan',(request,response)=>{
  try{const body=request.body??{};if(!['divar','sheypoor'].includes(body.source))throw new Error('منبع نامعتبر است.');response.json(sourceSearchPlan(body.source,body.topic,body.city,body.district));}
  catch(error){response.status(400).json({error:error instanceof Error?error.message:'محدوده معتبر نیست.'});}
});
app.post('/api/extension/business-contact', async(request,response)=>{
  try {const result=saveBusinessContact(db,request.body);response.json({saved:true,id:result.contact.id,duplicate:result.duplicate});}
  catch(error){response.status(400).json({error:error instanceof Error?error.message:'ثبت تماس کسب‌وکار ممکن نشد.'});}
});
app.post('/api/extension/runs',async(request,response)=>{
  try{const run=createCaptureRun(db,'captured_ads',request.body?.source,request.body);await persistDatabase();response.json(run);}
  catch(error){response.status(400).json({error:error instanceof Error?error.message:'ساخت اجرا ممکن نشد.'});}
});
app.patch('/api/extension/runs/:id',async(request,response)=>{
  try{const run=updateCaptureRun(db,'captured_ads',String(request.params.id),request.body);await persistDatabase();response.json(run);}
  catch(error){response.status(400).json({error:error instanceof Error?error.message:'ذخیرهٔ وضعیت ممکن نشد.'});}
});
app.post('/api/extension/capture', async (request, response) => {
  try {
    const result = saveCapturedBatch(request.body?.source, request.body?.items, request.body?.mode,request.body?.runId?String(request.body.runId):undefined);
    await persistDatabase();
    response.json(result);
  } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : 'ثبت آگهی ممکن نشد.' }); }
});
app.post('/api/extension/contact', async (request, response) => {
  try {
    const result = saveCapturedContact(request.body?.source, request.body);
    await persistDatabase();
    response.json({ id: result.id, phone: result.phone, saved: true });
  } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : 'ثبت شماره ممکن نشد.' }); }
});
app.post('/api/extension/focus-desktop', (_request, response) => {
  const signalPath = process.env.LEAD_RADAR_FOCUS_SIGNAL;
  const controlToken = process.env.LEAD_RADAR_CONTROL_TOKEN;
  if (!signalPath || !controlToken) {
    return response.json({ focused: false });
  }
  try {
    writeFileSync(signalPath, controlToken, 'utf8');
    return response.json({ focused: true });
  } catch {
    return response.json({ focused: false });
  }
});

app.use('/api', (request, response, next) => {
  if (isVercel && !authConfigured) return response.status(503).json({ error: 'ورود مدیریتی هنوز تنظیم نشده است.' });
  if (!isAuthenticated(request)) return response.status(401).json({ error: 'برای دیدن بانک شماره‌ها وارد پنل شوید.' });
  next();
});

app.post('/api/auth/logout', (_request, response) => {
  response.clearCookie(sessionCookie, { path: '/' });
  response.json({ ok: true });
});

app.get('/api/dashboard', (_request, response) => response.json(dashboard()));
app.get('/api/settings/rate-limit', (_request, response) => response.json(getRateLimitConfig()));
app.post('/api/settings/rate-limit', async (request, response) => {
  try {
    const updated = saveRateLimitConfig(request.body ?? {});
    applyRuntimeRateLimits(updated);
    void fetch(`${companionBase}/api/rate-limit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(updated),
      signal: AbortSignal.timeout(2000),
    }).catch(() => {});
    response.json({ ok: true, config: updated });
  } catch (error) {
    response.status(400).json({ error: error instanceof Error ? error.message : 'تنظیمات نامعتبر است.' });
  }
});
app.get('/api/rate-limit/telemetry', (_request, response) => {
  response.json({ config: getRateLimitConfig(), crawler: getCrawlerTelemetry() });
});
app.get('/api/settings/google-places', (_request, response) => response.json(googlePlacesStatus()));
app.post('/api/settings/google-places', (request, response) => {
  try {
    response.json(saveGooglePlacesApiKey(String(request.body?.apiKey ?? '')));
  } catch (error) {
    response.status(400).json({ error: error instanceof Error ? error.message : 'ذخیره کلید ممکن نشد.' });
  }
});
app.post('/api/business-contacts/places-search', async (request, response) => {
  try {
    const apiKey = getGooglePlacesApiKey();
    const result = await searchGooglePlaces(db, apiKey, String(request.body?.query ?? ''), String(request.body?.city ?? ''), Number(request.body?.maxResults ?? 20));
    response.json(result);
  } catch (error) {
    response.status(400).json({ error: error instanceof Error ? error.message : 'جست‌وجو در Google Places انجام نشد.' });
  }
});
app.get('/api/runtime',(_request,response)=>response.json({local:true,storage:'sqlite',cloud:false,version:'3.8.0',desktopWindow:Boolean(process.env.LEAD_RADAR_FOCUS_SIGNAL)}));
app.get('/api/bridge/status', (_request, response) => response.json(getBridgeSnapshot()));
app.post('/api/bridge/command', async (request, response) => {
  const action = String(request.body?.action ?? '');
  const payload = (request.body?.payload && typeof request.body.payload === 'object' && !Array.isArray(request.body.payload))
    ? request.body.payload as Record<string, unknown>
    : {};
  if (!isBridgeActionAllowed(action)) {
    return response.status(400).json({ error: 'فرمان نامعتبر است.' });
  }
  try {
    const result = await sendBridgeCommand(action, payload);
    return response.json({ result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'ارتباط با مرورگر Chrome برقرار نشد.';
    return response.status(message.includes('متصل نیست') ? 503 : 400).json({ error: message });
  }
});
app.post('/api/desktop/open-chrome', (request, response) => {
  const target = String(request.body?.url ?? '').trim();
  const allowedTargets = new Set([
    'chrome://extensions/',
    'https://divar.ir/',
    'https://www.sheypoor.com/',
    'https://www.google.com/maps',
    'https://neshan.org/maps',
    'https://balad.ir/',
    'https://avval.ir/',
  ]);
  if (!allowedTargets.has(target)) {
    return response.status(400).json({ error: 'آدرس انتخاب‌شده مجاز نیست.' });
  }
  const chromeBinary = process.env.LEAD_RADAR_CHROME_PATH;
  if (process.platform === 'win32') {
    const cmd = chromeBinary && existsSync(chromeBinary) ? chromeBinary : 'chrome.exe';
    execFile(cmd, [target], { windowsHide: true }, (err) => {
      if (err) {
        execFile('cmd.exe', ['/c', 'start', '', target], { windowsHide: true }, () => {});
      }
    });
    return response.json({ opened: true, url: target });
  }
  return response.status(400).json({ error: 'بازکردن مستقیم Chrome فقط در نسخهٔ ویندوز فعال است.' });
});
app.get('/api/business-contacts', (request,response)=>response.json(listBusinessContacts(db,{source:String(request.query.source||''),city:String(request.query.city||''),search:String(request.query.search||'')})));
app.post('/api/business-contacts',(request,response)=>{
  try{const result=saveBusinessContact(db,request.body);response.status(result.duplicate?200:201).json(result);}
  catch(error){response.status(400).json({error:error instanceof Error?error.message:'ثبت کسب‌وکار ممکن نشد.'});}
});
app.get('/api/business-contacts/export.xlsx',async(request,response)=>{
  try{const contacts=businessContactExportAds(db,{source:String(request.query.source||''),city:String(request.query.city||''),search:String(request.query.search||'')});response.setHeader('content-type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');response.setHeader('content-disposition','attachment; filename="lead-radar-business.xlsx"');response.send(await adsWorkbook(contacts,'تماس‌های عمومی کسب‌وکارها'));}
  catch(error){response.status(400).json({error:error instanceof Error?error.message:'خروجی ساخته نشد.'});}
});
app.get('/api/backup.sqlite',async(_request,response)=>{
  try{const bytes=await databaseBackup(db);response.setHeader('content-type','application/vnd.sqlite3');response.setHeader('content-disposition',`attachment; filename="lead-radar-backup-${new Date().toISOString().slice(0,10)}.sqlite"`);response.send(bytes);}
  catch{response.status(503).json({error:'ساخت پشتیبان سازگار ممکن نشد؛ هیچ اطلاعاتی تغییر نکرد.'});}
});
app.get('/api/data/status',(_request,response)=>response.json(dataResetStatus(db,'main')));
for(const [action,handler] of [['reset',resetData],['restore',restoreData]] as const)app.post(`/api/data/${action}`,async(request,response)=>{
  try{const result=handler(db,'main',request.body??{});await persistDatabase();response.json(result);}catch(error){response.status(400).json({error:error instanceof Error?error.message:'تغییر بانک ممکن نشد.'});}
});
app.use('/api/companion',async(request,response)=>{
  if(isVercel)return response.status(400).json({error:'در نسخهٔ آنلاین از افزونه استفاده کن.'});
  if(!/^\/(?:state|rate-limit|capture-runs(?:\/history(?:\/(?:delete|restore))?|\/[a-z0-9-]+\/(?:cancel|resume|focus))?|listings(?:\/\d+(?:\/(?:enrich|reveal-contact))?)?|export\.(?:csv|xlsx)|data\/(?:status|reset|restore)|browser\/(?:divar|sheypoor)\/(?:search|navigate|open-ad|login|login-status|tabs|extract|capture-contact))$/.test(request.path))return response.status(404).json({error:'مسیر نامعتبر است.'});
  try{const target=new URL(companionBase+'/api'+request.url);const result=await fetch(target,{method:request.method,headers:{'content-type':'application/json'},body:['GET','HEAD'].includes(request.method)?undefined:JSON.stringify(request.body??{}),signal:AbortSignal.timeout(60000)});
    response.status(result.status);for(const name of ['content-type','content-disposition']){const value=result.headers.get(name);if(value)response.setHeader(name,value);}response.send(Buffer.from(await result.arrayBuffer()));
  }catch{response.status(503).json({error:'همراه مرورگر فعال نیست. npm run companion را اجرا کن.'});}
});
for (const [path, table] of [['runs', 'runs'], ['capture-runs', 'captured_ads_runs']] as Array<[string, HistoryTable]>) {
  app.get(`/api/${path}/history`, (_request, response) => response.json(historyCounts(db, table)));
  for (const [action, handler] of [['delete', deleteHistory], ['restore', restoreHistory]] as const) {
    app.post(`/api/${path}/history/${action}`, async (request, response) => {
      try { const result = handler(db, table, request.body ?? {}); await persistDatabase(); response.json(result); }
      catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : 'تغییر تاریخچه ممکن نشد.' }); }
    });
  }
}
app.get('/api/capture-runs',(_request,response)=>response.json(listCaptureRuns(db,'captured_ads')));
app.get('/api/captured-ads', (request, response) => response.json(listCapturedAds({
  source: String(request.query.source ?? ''), status: String(request.query.status ?? ''), search: String(request.query.search ?? ''),runId:String(request.query.runId??''),phoneOnly:request.query.phoneOnly==='1',
})));
app.post('/api/captured-ads/import', async (request, response) => {
  if (request.body?.confirm !== true) return response.status(400).json({ error: 'تأیید انتقال داده به ابر لازم است.' });
  try { const result = importCapturedAds(request.body?.items); await persistDatabase(); response.json(result); }
  catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : 'انتقال ممکن نشد.' }); }
});
app.patch('/api/captured-ads/:id', async (request, response) => {
  try {
    const result = updateCapturedAd(Number(request.params.id), String(request.body?.status ?? ''), String(request.body?.note ?? ''));
    if (!result) return response.status(404).json({ error: 'آگهی پیدا نشد.' });
    await persistDatabase();
    response.json(result);
  } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : 'به‌روزرسانی ممکن نشد.' }); }
});
app.post('/api/captured-ads/bulk-status', async (request, response) => {
  try {
    const ids = Array.isArray(request.body?.ids) ? request.body.ids.map(Number) : [];
    const changed = bulkUpdateCapturedAds(ids, String(request.body?.status ?? ''));
    await persistDatabase();
    response.json({ ok: true, changed });
  } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : 'تغییر گروهی ممکن نشد.' }); }
});
app.post('/api/captured-ads/bulk-delete', async (request, response) => {
  try {
    if (request.body?.confirm !== true) return response.status(400).json({ error: 'تأیید حذف لازم است.' });
    const ids = Array.isArray(request.body?.ids) ? request.body.ids.map(Number) : [];
    const changed = deleteCapturedAdsByIds(ids);
    await persistDatabase();
    response.json({ ok: true, changed });
  } catch (error) { response.status(400).json({ error: error instanceof Error ? error.message : 'حذف گروهی ممکن نشد.' }); }
});
app.get('/api/captured-ads/export.csv', (request, response) => {
  const ads = listCapturedAds({ source: String(request.query.source ?? ''), status: String(request.query.status ?? ''), search: String(request.query.search ?? ''),runId:String(request.query.runId??''),phoneOnly:exportPhoneOnly(request.query.phoneOnly) });
  response.setHeader('content-type', 'text/csv; charset=utf-8');
  response.setHeader('content-disposition', 'attachment; filename="lead-radar-captured.csv"');
  response.send(capturedCsv(ads));
});
app.get('/api/captured-ads/export.xlsx',async(request,response)=>{
  const ads=listCapturedAds({source:String(request.query.source??''),status:String(request.query.status??''),search:String(request.query.search??''),runId:String(request.query.runId??''),phoneOnly:exportPhoneOnly(request.query.phoneOnly)});
  response.setHeader('content-type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  response.setHeader('content-disposition','attachment; filename="lead-radar-ads.xlsx"');
  response.send(await adsWorkbook(ads));
});
app.get('/api/extension-token', (_request, response) => response.json(extensionTokenStatus()));
app.post('/api/extension-token', async (request, response) => {
  if (request.body?.confirm !== true) return response.status(400).json({ error: 'تأیید ساخت کلید لازم است.' });
  try { const result = issueExtensionToken(); await persistDatabase(); response.json(result); }
  catch (error) { response.status(409).json({ error: error instanceof Error ? error.message : 'ساخت کلید ممکن نشد.' }); }
});
app.delete('/api/extension-token', async (_request, response) => {
  try { revokeExtensionTokens(); await persistDatabase(); response.json({ ok: true }); }
  catch (error) { response.status(409).json({ error: error instanceof Error ? error.message : 'لغو کلید ممکن نشد.' }); }
});
app.get('/api/projects', (_request, response) => response.json(listProjects()));
app.get('/api/sources', (_request, response) => response.json(sourceCatalog));
app.get('/api/campaigns', (_request, response) => response.json(listCampaigns()));

app.post('/api/campaigns/topic', async (request, response) => {
  try {
    const body = request.body as Record<string, unknown>;
    if (body.complianceAccepted !== true) return response.status(400).json({ error: 'پذیرش قوانین استفاده مسئولانه الزامی است.' });
    const topic = normalizeTopic(body.topic);
    const city = normalizeCity(body.city);
    const allowed = new Set(sourceCatalog.filter(source=>source.access==='public-phone').map((source) => source.id));
    const requested = Array.isArray(body.sources) ? body.sources.map(String) : [...allowed];
    const sourceIds = [...new Set(requested.filter((source): source is BuiltInSourceId => allowed.has(source as BuiltInSourceId)))];
    if (!sourceIds.length) return response.status(400).json({ error: 'منبع خودکار عمومی انتخاب نشده؛ برای دیوار، شیپور و نقشه‌ها از مرورگر استفاده کن.' });
    const config = getRateLimitConfig();
    const maxPages = Math.max(1, Math.min(isVercel ? 7 : 100, Number(body.maxPages ?? (isVercel ? 7 : config.maxPagesPerJob))));
    const campaign = createCampaign({ topic, city, region: String(body.region ?? '').trim().slice(0, 80), sources: sourceIds });
    const defaultDelay = Math.max(1_000, Math.min(60_000, Number(body.delayMs ?? config.crawlDelayMs)));
    const projects = sourceIds.map((sourceId) => {
      const source = sourceCatalog.find((item) => item.id === sourceId)!;
      const targetUrl = validatePublicUrl(buildSourceSearchUrl(sourceId, topic, city)).toString();
      return createProject({
        campaignId: campaign.id,
        name: `${topic} • ${source.label}${city === 'کل ایران' ? '' : ` • ${city}`}`,
        targetUrl,
        source: sourceId,
        city: city === 'کل ایران' ? '' : city,
        keywords: [topic],
        maxPages,
        delayMs: defaultDelay,
      });
    });
    const runs = projects.map((project) => {
      const run = createRun(project.id);
      if (!isVercel) startRun(run.id);
      return run;
    });
    if (isVercel) {
      await Promise.all(runs.map((run) => runNow(run.id)));
      await persistDatabase();
    }
    response.status(isVercel ? 200 : 202).json({ topic, city, campaign: getCampaign(campaign.id)!, projects, runs: runs.map((run) => getRun(run.id)!) });
  } catch (error) {
    response.status(400).json({ error: error instanceof Error ? error.message : 'ورودی نامعتبر است.' });
  }
});

app.post('/api/campaigns/:id/run', async (request, response) => {
  const campaign = getCampaign(Number(request.params.id));
  if (!campaign) return response.status(404).json({ error: 'پویش پیدا نشد.' });
  const projects = listProjects().filter((project) => project.campaignId === campaign.id);
  const runnable = projects.filter((project) => project.status !== 'running');
  if (!runnable.length) return response.status(409).json({ error: 'منابع این پویش همین حالا در حال اجرا هستند.' });
  const runs = runnable.map((project) => {
    const run = createRun(project.id);
    if (!isVercel) startRun(run.id);
    return run;
  });
  if (isVercel) {
    await Promise.all(runs.map((run) => runNow(run.id)));
    await persistDatabase();
  }
  response.status(isVercel ? 200 : 202).json({ campaign: getCampaign(campaign.id), runs: runs.map((run) => getRun(run.id)!) });
});

app.post('/api/projects', async (request, response) => {
  try {
    const body = request.body as Record<string, unknown>;
    if (body.complianceAccepted !== true) return response.status(400).json({ error: 'پذیرش قوانین استفاده مسئولانه الزامی است.' });
    const name = String(body.name ?? '').trim();
    if (name.length < 3 || name.length > 100) return response.status(400).json({ error: 'نام پروژه باید بین ۳ تا ۱۰۰ نویسه باشد.' });
    const targetUrl = validatePublicUrl(String(body.targetUrl ?? '')).toString();
    const allowedSources: SourceId[] = ['auto', 'divar', 'sheypoor', 'iran-tejarat', 'niyazban', 'niaz', 'generic'];
    const source = allowedSources.includes(body.source as SourceId) ? body.source as SourceId : 'auto';
    const keywords = Array.isArray(body.keywords) ? body.keywords.map(String).map((item) => item.trim()).filter(Boolean).slice(0, 12) : String(body.keywords ?? '').split(/[،,]/).map((item) => item.trim()).filter(Boolean).slice(0, 12);
    const config = getRateLimitConfig();
    const maxPages = Math.max(1, Math.min(isVercel ? 7 : 200, Number(body.maxPages ?? (isVercel ? 7 : config.maxPagesPerJob))));
    const delayMs = Math.max(1_000, Math.min(60_000, Number(body.delayMs ?? config.crawlDelayMs)));
    const project = createProject({ name, targetUrl, source, city: String(body.city ?? '').trim().slice(0, 80), keywords, maxPages, delayMs });
    await persistDatabase();
    response.status(201).json(project);
  } catch (error) {
    response.status(400).json({ error: error instanceof Error ? error.message : 'ورودی نامعتبر است.' });
  }
});

app.post('/api/projects/:id/run', async (request, response) => {
  const project = getProject(Number(request.params.id));
  if (!project) return response.status(404).json({ error: 'پروژه پیدا نشد.' });
  if (project.status === 'running') return response.status(409).json({ error: 'این پروژه همین حالا در حال اجراست.' });
  const run = createRun(project.id);
  if (isVercel) {
    await runNow(run.id);
    await persistDatabase();
  } else {
    startRun(run.id);
  }
  response.status(isVercel ? 200 : 202).json(getRun(run.id));
});

app.get('/api/runs', (_request, response) => response.json(listRuns()));
app.get('/api/runs/:id', (request, response) => {
  const run = getRun(Number(request.params.id));
  if (!run) return response.status(404).json({ error: 'اجرا پیدا نشد.' });
  response.json(run);
});
app.post('/api/runs/:id/cancel', async (request, response) => {
  const id=Number(request.params.id);let stopped = cancelRun(id);
  const run=getRun(id);
  if(!stopped&&run&&['running','queued'].includes(run.status)){updateRun(id,{status:'cancelled',finishedAt:new Date().toISOString(),message:'اجرای باقی‌مانده از نشست قبلی لغو شد'});setProjectStatus(run.projectId,'ready');stopped=true;}
  if(stopped)await persistDatabase();
  response.status(stopped ? 202 : 409).json({ ok: stopped, error: stopped ? undefined : 'این اجرا فعال نیست.' });
});

app.get('/api/leads', (request, response) => {
  const projectId = request.query.projectId ? Number(request.query.projectId) : undefined;
  const campaignId = request.query.campaignId ? Number(request.query.campaignId) : undefined;
  response.json(enrichBusinessLeads(db,listLeads({ projectId, campaignId, search: String(request.query.search ?? ''), status: request.query.status ? String(request.query.status) : undefined, limit: Number(request.query.limit ?? 300) })));
});
for(const [action,handler] of [['clear',clearLeadBank],['restore',restoreLeadBank]] as const)app.post(`/api/leads/bank/${action}`,async(request,response)=>{
  try{const result=handler(db,request.body??{});await persistDatabase();response.json(result);}catch(error){response.status(400).json({error:error instanceof Error?error.message:'تغییر بانک سرنخ‌ها ممکن نشد.'});}
});

app.patch('/api/leads/:id', async (request, response) => {
  const id = Number(request.params.id);
  const allowed: Lead['status'][] = ['new', 'qualified', 'contacted', 'excluded'];
  const status = request.body?.status as Lead['status'] | undefined;
  const note = typeof request.body?.note === 'string' ? request.body.note : undefined;
  if (status !== undefined && !allowed.includes(status)) return response.status(400).json({ error: 'وضعیت نامعتبر است.' });
  if (status === undefined && note === undefined) return response.status(400).json({ error: 'تغییری ارسال نشده است.' });
  const updated = status !== undefined ? updateLeadStatus(id, status, note) : updateLeadNote(id, note!);
  if (updated) await persistDatabase();
  response.status(updated ? 200 : 404).json(updated ? { ok: true } : { error: 'سرنخ پیدا نشد.' });
});
app.post('/api/leads/bulk-status', async (request, response) => {
  const allowed: Lead['status'][] = ['new', 'qualified', 'contacted', 'excluded'];
  const status = request.body?.status as Lead['status'];
  if (!allowed.includes(status)) return response.status(400).json({ error: 'وضعیت نامعتبر است.' });
  const ids = Array.isArray(request.body?.ids) ? request.body.ids.map(Number) : [];
  const changed = bulkUpdateLeadsStatus(ids, status);
  await persistDatabase();
  response.json({ ok: true, changed });
});
app.post('/api/leads/bulk-delete', async (request, response) => {
  if (request.body?.confirm !== true) return response.status(400).json({ error: 'تأیید حذف لازم است.' });
  const ids = Array.isArray(request.body?.ids) ? request.body.ids.map(Number) : [];
  const changed = deleteLeadsByIds(ids);
  await persistDatabase();
  response.json({ ok: true, changed });
});

function csvCell(value: unknown): string {
  let text = String(value ?? '');
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function sendCsv(response: express.Response, leads: Lead[], name: string): void {
  const header = ['عنوان', 'شماره تماس', 'شهر', 'دسته‌بندی', 'منبع', 'امتیاز', 'وضعیت', 'لینک', 'تاریخ'];
  const rows = leads.map((lead) => [lead.title, lead.phone, lead.city, lead.category, lead.source, lead.score, lead.status, lead.url, lead.discoveredAt]);
  const csv = `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
  response.setHeader('content-type', 'text/csv; charset=utf-8');
  response.setHeader('content-disposition', `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`);
  response.send(csv);
}

app.get('/api/export.csv', (request, response) => {
  const projectId = request.query.projectId ? Number(request.query.projectId) : undefined;
  sendCsv(response, listLeads({ projectId, limit: 100_000 }), 'lead-radar');
});
app.get('/api/export/all.xlsx',async(request,response)=>{
  try {
    const count=Number((db.prepare('SELECT COUNT(*) n FROM leads').get() as {n:number}).n);
    if(count>100000)throw new Error('بانک منابع عمومی بیش از سقف خروجی یکجا است؛ خروجی ناقص ساخته نشد.');
    const groups=[{origin:'بانک محلی تماس‌های عمومی',ads:enrichBusinessLeads(db,listLeads({limit:100000})).map(lead=>({...lead,topic:lead.category,region:lead.address||'',price:'',description:lead.description||'',note:'',saved_at:lead.discoveredAt,contact_source:lead.contactSource||'public-html',website:lead.website||'',address:lead.address||'',verified_at:lead.verifiedAt||'',provenance:JSON.stringify(lead.provenance||[])}))},{origin:'بانک محلی افزونه',ads:db.prepare('SELECT * FROM captured_ads ORDER BY saved_at DESC').all() as unknown as ExportAd[]}];
    if(request.query.includeCompanion==='1'){
      groups.push({origin:'مرورگر محلی',ads:await companionExportAds()});
    }
    const bytes=await adsWorkbook(combineExportAds(groups),'خروجی کلی تمام بانک‌ها', { includeSummary: true });
    response.setHeader('content-type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');response.setHeader('content-disposition','attachment; filename="lead-radar-all.xlsx"');response.send(bytes);
  }catch(error){response.status(503).json({error:error instanceof Error&&/خروجی|بانک|داده/.test(error.message)?error.message:'همراه محلی در دسترس نیست؛ آن را اجرا کن تا خروجی کلی کامل ساخته شود.'});}
});
app.get('/api/export.xlsx',async(request,response)=>{const leads=filterExportLeads(enrichBusinessLeads(db,listLeads({campaignId:request.query.campaignId?Number(request.query.campaignId):undefined,limit:100000})),request.query);response.setHeader('content-type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');response.setHeader('content-disposition','attachment; filename="lead-radar.xlsx"');response.send(await adsWorkbook(leads.map(lead=>({...lead,topic:lead.category,region:lead.address||'',price:'',description:lead.description||'',note:lead.note||'',saved_at:lead.discoveredAt,website:lead.website||'',address:lead.address||'',rating:lead.rating||'',review_count:lead.reviewCount||0,opening_hours:lead.openingHours||'',coordinates:lead.coordinates||'',email:lead.email||'',social_links:lead.socialLinks||'',contact_source:lead.contactSource||'public-html',verified_at:lead.verifiedAt||'',provenance:JSON.stringify(lead.provenance||[])})), 'بانک سرنخ‌ها', { includeSummary: request.query.summary === '1' }));});

app.get('/api/campaigns/:id/export.csv', (request, response) => {
  const campaign = getCampaign(Number(request.params.id));
  if (!campaign) return response.status(404).json({ error: 'پویش پیدا نشد.' });
  sendCsv(response, listLeads({ campaignId: campaign.id, limit: 100_000 }), `lead-radar-campaign-${campaign.id}`);
});

const webRoot = resolve('dist/web');
if (existsSync(webRoot)) {
  app.use(express.static(webRoot));
  app.get(/.*/, (_request, response) => response.sendFile(resolve(webRoot, 'index.html')));
}

app.use((error: Error, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
  console.error(error);
  response.status(500).json({ error: 'خطای داخلی سرویس' });
});

if (!isVercel) {
  const server = app.listen(port, '127.0.0.1', () => console.log(`Lead Radar API: http://127.0.0.1:${port}`));
  attachExtensionWebSocket(server);
  stopDesktop=()=>server.close(()=>{db.close();process.exit(0);});
  server.ref();
}

export default app;
