import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { execFile, spawn } from 'node:child_process';
import { resolve } from 'node:path';
import type { BuiltInSourceId, Lead, SourceId } from '../shared/types.js';
import { APP_VERSION } from '../shared/app-version.js';
import { parseClampedInt, safeCsvCell } from '../shared/security.js';
import { attachExtensionWebSocket, broadcastBridgeEvent, getBridgeSnapshot, isBridgeActionAllowed, sendBridgeCommand } from './extension-bridge.js';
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
import { ensureBusinessContactSchema, enrichBusinessLeads, saveBusinessContact, saveManualLead, listBusinessContacts, businessContactExportAds } from './business-intake.js';
import { searchGooglePlaces } from './google-places.js';
import { databaseBackup } from './local-backup.js';
import { filterExportLeads } from './lead-query.js';
import { installDesktopUpdateGate } from '../shared/desktop-update-gate.js';
import { setConfiguredBrowserInterval, setConfiguredHourlyLimit, setConfiguredMaxBrowserAds, setConfiguredSourceIntervals } from '../shared/browser-rate-limit.js';
import { activateLicenseToken, clearStoredLicense, evaluateCurrentLicense, installLicenseMiddleware } from './license-guard.js';
import { applyDesktopUpdateNow, checkForUpdatesNow, getAutoUpdateState, startAutoUpdateScheduler } from './auto-updater.js';
import { MESSENGER_PLATFORMS, parseRecipientInput, renderOutreachMessage, type MessengerPlatform } from '../shared/outreach.js';
import { assertValidPlatform, addToBlacklist, approveOutreachItems, createOutreachCampaign, deleteOutreachTemplate, ensureOutreachSchema, getOutreachCampaign, listBlacklist, listOutreachCampaigns, listOutreachTemplates, outreachSummaryStats, removeFromBlacklist, saveOutreachTemplate } from './outreach-db.js';
import { activeOutreachCount, cancelOutreachCampaign, pauseOutreachCampaign, retryFailedOutreachItems, skipOutreachItem, startOutreachCampaign } from './outreach-worker.js';
import { getAgentApiEnabled, installAgentApi } from './agent-api.js';
import { installCloudRelayRoutes, startCloudRelayScheduler, stopCloudflareTunnel } from './cloud-relay.js';
import { installTrustRoutes } from './trust-routes.js';
import { evaluatePlanExportLimit, installBillingRoutes } from './plan-guard.js';
import { installSetupHealthRoutes } from './setup-health.js';
import { installOnboardingRoutes } from './onboarding-routes.js';
import { installSourceHealthRoutes } from './source-health.js';
import { installDataSafetyRoutes, recoverInterruptedRuns, startBackupScheduler } from './data-safety.js';
import { createDefaultLogger } from './logger.js';
import { installObservabilityRoutes } from './observability.js';
import { installLeadScoringRoutes } from './scoring-routes.js';
import { installDedupRoutes } from './dedup-merge.js';
import { installCrmRoutes } from './crm-routes.js';
import { installOutreachSequenceRoutes } from './outreach-sequences.js';
import { installCampaignAnalyticsRoutes } from './campaign-analytics.js';
import { installTargetingRoutes } from './targeting-routes.js';
import { installEnrichmentRoutes } from './enrichment.js';
import { installImportExportProRoutes } from './import-export-pro.js';
import { installTeamRoutes } from './team-routes.js';
import { installCompetitorWatchRoutes } from './competitor-watch.js';
import { installAiAssistRoutes } from './ai-assist.js';
import { installAutomationRoutes } from './automation-rules.js';
import { installIntegrationsRoutes } from './integrations-routes.js';
import { installWorkspaceRoutes } from './workspaces-routes.js';
import { installSourceExpansionRoutes } from './directory-adapter-template.js';
import { installMotivationalDashboardRoutes } from './motivational-dashboard.js';
import { installMobileCompanionRoutes } from './mobile-pairing.js';
import { installPlaybooksRoutes } from './playbooks-routes.js';
import { installComplianceRoutes } from './compliance-routes.js';
import { installPerformanceRoutes } from './performance.js';
import { constantTimeTokenMatch, equalHex, sendCsv } from './server-helpers.js';
import { databasePath, reopenDatabase } from './db.js';
import { dirname, join as joinPath } from 'node:path';

function companionHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (process.env.LEAD_RADAR_COMPANION_TOKEN) headers['x-companion-token'] = process.env.LEAD_RADAR_COMPANION_TOKEN;
  return headers;
}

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
ensureOutreachSchema();
applyRuntimeRateLimits(getRateLimitConfig());

app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false }));
app.use((request, response, next) => {
  const host = String(request.headers.host || '').split(':')[0]?.toLowerCase();
  const isForwardedTunnel = Boolean(request.headers['cf-connecting-ip'] || request.headers['x-forwarded-host']);
  const isAgentPublicRoute =
    isForwardedTunnel
    && getAgentApiEnabled()
    && (request.path === '/api/openapi.json' || (request.path.startsWith('/api/v1/') && !request.path.startsWith('/api/v1/key') && !request.path.startsWith('/api/v1/cloud-relay') && !request.path.startsWith('/api/v1/tunnel')));
  if (!isAgentPublicRoute && host && host !== '127.0.0.1' && host !== 'localhost') {
    response.status(403).json({ error: 'دسترسی فقط از همین دستگاه مجاز است.' });
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS') {
    const origin = request.headers.origin;
    const isExtensionRoute = request.path.startsWith('/api/extension/');
    if (origin && !isAgentPublicRoute) {
      const allowedOrigins = new Set([
        `http://127.0.0.1:${port}`,
        `http://localhost:${port}`,
        ...(process.env.NODE_ENV !== 'production' ? ['http://127.0.0.1:5173', 'http://localhost:5173'] : []),
      ]);
      const allowed = allowedOrigins.has(origin) || (isExtensionRoute && origin.startsWith('chrome-extension://'));
      if (!allowed) {
        response.status(403).json({ error: 'درخواست از مبدأ دیگری مجاز نیست.' });
        return;
      }
    }
  }
  next();
});
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    const allowed = new Set([
      `http://127.0.0.1:${port}`,
      `http://localhost:${port}`,
      ...(process.env.NODE_ENV !== 'production' ? ['http://127.0.0.1:5173', 'http://localhost:5173'] : []),
    ]);
    callback(null, allowed.has(origin) || origin.startsWith('chrome-extension://'));
  },
}));
const defaultJsonParser = express.json({ limit: '2mb' });
app.use((request, response, next) => {
  if (request.path === '/api/trust/verify-backup-file') return next();
  return defaultJsonParser(request, response, next);
});
let databaseQueue=Promise.resolve();
app.use('/api',async(request,response,next)=>{
  if(!isVercel||request.path==='/health'||request.path==='/auth/login')return next();
  const previous=databaseQueue;let release!:()=>void;
  databaseQueue=new Promise<void>(resolve=>{release=resolve;});await previous;
  let released=false;const done=()=>{if(!released){released=true;release();}};
  response.once('finish',done);response.once('close',done);
  try{await refreshDatabase();if(response.destroyed){done();return;}next();}catch{response.status(503).json({error:'پایگاه ابری فعلاً در دسترس نیست؛ دادهٔ خالی جایگزین آن نشده است.'});}
});

app.get('/api/health', (_request, response) => response.json({ ok: true, service: 'lead-radar', version: APP_VERSION, runtimeId:process.env.LEAD_RADAR_RUNTIME_ID||'development', time: new Date().toISOString() }));
app.post('/api/desktop/shutdown',(request,response)=>{
  if(!constantTimeTokenMatch(request.get('x-desktop-token'),process.env.LEAD_RADAR_CONTROL_TOKEN))return response.status(403).json({error:'Not authorized'});
  response.once('finish',()=>stopDesktop());response.json({ok:true});
});
installDesktopUpdateGate(app,()=>dataResetStatus(db,'main').active + activeOutreachCount());
app.get('/api/license/status', (_request, response) => response.json(evaluateCurrentLicense().snapshot));
app.post('/api/license/activate', (request, response) => {
  try {
    const token = String(request.body?.token ?? '');
    const snapshot = activateLicenseToken(token);
    response.json({ ok: true, license: snapshot });
  } catch (error) {
    response.status(400).json({ error: error instanceof Error ? error.message : 'فعال‌سازی لایسنس انجام نشد.' });
  }
});
app.post('/api/license/deactivate', (_request, response) => {
  clearStoredLicense();
  response.json({ ok: true, license: evaluateCurrentLicense().snapshot });
});
installLicenseMiddleware(app);

const passwordHash = process.env.APP_PASSWORD_SHA256;
const sessionSecret = process.env.APP_SESSION_SECRET;
const authConfigured = Boolean(passwordHash && sessionSecret);
const sessionCookie = 'lead_radar_session';
const sessionLifetime = 7 * 24 * 60 * 60 * 1000;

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
  if (failedLoginAttempts.size > 500) {
    for (const [k, v] of failedLoginAttempts.entries()) {
      if (now > v.resetAt) failedLoginAttempts.delete(k);
    }
  }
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
    const mins = getRateLimitConfig().lockoutMinutes;
    return response.status(429).json({ error: `تعداد تلاش‌های ناموفق بیش از حد مجاز است. لطفاً ${mins.toLocaleString('fa-IR')} دقیقه دیگر دوباره تلاش کنید.` });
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
app.post('/api/extension/rate-limit', (request, response) => {
  try {
    const updated = saveRateLimitConfig(request.body ?? {});
    applyRuntimeRateLimits(updated);
    void fetch(`${companionBase}/api/rate-limit`, {
      method: 'POST',
      headers: companionHeaders(),
      body: JSON.stringify(updated),
      signal: AbortSignal.timeout(2000),
    }).catch(() => {});
    broadcastBridgeEvent({ type: 'rate-limit-updated', rateLimit: updated });
    response.json({ ok: true, rateLimit: updated });
  } catch (error) {
    response.status(400).json({ error: error instanceof Error ? error.message : 'تنظیمات سرعت نامعتبر است.' });
  }
});
app.post('/api/extension/manual-contact', async (request, response) => {
  try {
    const result = saveManualLead(db, request.body);
    await persistDatabase();
    response.json({ saved: true, ...result });
  } catch (error) {
    response.status(400).json({ error: error instanceof Error ? error.message : 'ثبت دستی تماس ممکن نشد.' });
  }
});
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
  const isPanelOnlyV1 = request.path.startsWith('/v1/key')
    || request.path.startsWith('/v1/cloud-relay')
    || request.path.startsWith('/v1/tunnel');
  if (request.path === '/openapi.json' || request.path.startsWith('/billing/') || request.path.startsWith('/setup/') || (request.path.startsWith('/v1/') && !isPanelOnlyV1)) {
    return next();
  }
  if (isPanelOnlyV1 && Boolean(request.headers['cf-connecting-ip'] || request.headers['x-forwarded-host'])) {
    return response.status(403).json({ error: 'تنظیمات تونل و اتصال ابری فقط از داخل همین کامپیوتر مجاز است.' });
  }
  if (isVercel && !authConfigured) return response.status(503).json({ error: 'ورود مدیریتی هنوز تنظیم نشده است.' });
  if (!isAuthenticated(request)) return response.status(401).json({ error: 'برای دیدن بانک شماره‌ها وارد پنل شوید.' });
  next();
});
installAgentApi(app, isAuthenticated);
installCloudRelayRoutes(app, port);
installTrustRoutes(app);
installBillingRoutes(app);
installSetupHealthRoutes(app, { isAuthenticated, authConfigured });
installOnboardingRoutes(app);
installSourceHealthRoutes(app);
const backupDir = process.env.LEAD_RADAR_BACKUP_DIR || joinPath(dirname(databasePath), 'backups');
installDataSafetyRoutes(app, { getDb: () => db, backupDir, dbPath: databasePath, reopenFn: () => { reopenDatabase(); } });
recoverInterruptedRuns(db);
const appLogger = createDefaultLogger(dirname(databasePath));
appLogger.info('server', 'startup', 'سرویس محلی رادار سرنخ راه‌اندازی شد');
installObservabilityRoutes(app, { getDb: () => db, dbPath: databasePath, logger: appLogger });
installLeadScoringRoutes(app);
installDedupRoutes(app);
installCrmRoutes(app);
installOutreachSequenceRoutes(app);
installCampaignAnalyticsRoutes(app);
installTargetingRoutes(app);
installEnrichmentRoutes(app);
installImportExportProRoutes(app);
installTeamRoutes(app);
installCompetitorWatchRoutes(app);
installAiAssistRoutes(app);
installAutomationRoutes(app);
installIntegrationsRoutes(app);
installWorkspaceRoutes(app);
installSourceExpansionRoutes(app);
installMotivationalDashboardRoutes(app);
installMobileCompanionRoutes(app);
installPlaybooksRoutes(app);
installComplianceRoutes(app);
installPerformanceRoutes(app);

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
      headers: companionHeaders(),
      body: JSON.stringify(updated),
      signal: AbortSignal.timeout(2000),
    }).catch(() => {});
    broadcastBridgeEvent({ type: 'rate-limit-updated', rateLimit: updated });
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
app.get('/api/runtime',(_request,response)=>response.json({local:true,storage:'sqlite',cloud:false,version:APP_VERSION,desktopWindow:Boolean(process.env.LEAD_RADAR_FOCUS_SIGNAL),license:evaluateCurrentLicense().snapshot}));
app.get('/api/updates/status', (_request, response) => response.json(getAutoUpdateState()));
app.post('/api/updates/check', async (_request, response) => {
  response.json(await checkForUpdatesNow());
});
app.post('/api/updates/apply', async (request, response) => {
  try {
    const version = request.body?.version ? String(request.body.version) : undefined;
    response.json(await applyDesktopUpdateNow(version));
  } catch (error) {
    response.status(400).json({ error: error instanceof Error ? error.message : 'اجرای آپدیت انجام نشد.' });
  }
});
app.get('/api/outreach/stats', (_request, response) => response.json(outreachSummaryStats()));
app.get('/api/outreach/platforms', async (_request, response) => {
  let statuses: Array<{ platform: string; open: boolean; state: string; message: string }> = [];
  try {
    const res = await fetch(`${companionBase}/api/messengers/status`, { headers: companionHeaders(), signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const payload = (await res.json()) as { platforms?: typeof statuses };
      statuses = payload.platforms ?? [];
    }
  } catch { /* companion offline */ }
  response.json({
    platforms: MESSENGER_PLATFORMS.map((meta) => {
      const st = statuses.find((s) => s.platform === meta.id);
      return {
        ...meta,
        open: st?.open ?? false,
        state: st?.state ?? 'not-open',
        statusMessage: st?.message ?? 'سرویس مرورگر همراه هنوز باز نشده است.',
      };
    }),
  });
});
for (const action of ['open', 'close'] as const) {
  app.post(`/api/outreach/browser/:platform/${action}`, async (request, response) => {
    try {
      const platform = assertValidPlatform(request.params.platform);
      const res = await fetch(`${companionBase}/api/messengers/${encodeURIComponent(platform)}/${action}`, {
        method: 'POST',
        headers: companionHeaders(),
        body: '{}',
        signal: AbortSignal.timeout(35_000),
      });
      const data = await res.json().catch(() => ({}));
      response.status(res.status).json(data);
    } catch (err) {
      if (err instanceof Error && err.message.includes('معتبر نیست')) return response.status(400).json({ error: err.message });
      response.status(503).json({ error: 'همراه مرورگر در دسترس نیست.' });
    }
  });
}
app.get('/api/outreach/browser/:platform/status', async (request, response) => {
  try {
    const platform = assertValidPlatform(request.params.platform);
    const res = await fetch(`${companionBase}/api/messengers/${encodeURIComponent(platform)}/status`, {
      headers: companionHeaders(),
      signal: AbortSignal.timeout(6000),
    });
    const data = await res.json().catch(() => ({}));
    response.status(res.status).json(data);
  } catch (err) {
    if (err instanceof Error && err.message.includes('معتبر نیست')) return response.status(400).json({ error: err.message });
    response.status(503).json({ error: 'همراه مرورگر در دسترس نیست.' });
  }
});
app.get('/api/outreach/templates', (_request, response) => response.json(listOutreachTemplates()));
app.post('/api/outreach/templates', (request, response) => {
  try {
    const saved = saveOutreachTemplate({
      id: request.body?.id ? Number(request.body.id) : undefined,
      name: String(request.body?.name ?? ''),
      platform: (String(request.body?.platform || 'all') as MessengerPlatform | 'all'),
      body: String(request.body?.body ?? ''),
    });
    response.json(saved);
  } catch (error) {
    response.status(400).json({ error: error instanceof Error ? error.message : 'ذخیره قالب ممکن نشد.' });
  }
});
app.delete('/api/outreach/templates/:id', (request, response) => {
  response.json({ deleted: deleteOutreachTemplate(Number(request.params.id)) });
});
app.post('/api/outreach/parse-recipients', (request, response) => {
  const recipients = parseRecipientInput(String(request.body?.text ?? ''));
  response.json({ recipients, count: recipients.length });
});
app.post('/api/outreach/preview', (request, response) => {
  const template = String(request.body?.template ?? '');
  const sample = (request.body?.sample ?? {}) as Record<string, string>;
  response.json({ preview: renderOutreachMessage(template, sample) });
});
app.get('/api/outreach/campaigns', (_request, response) => response.json(listOutreachCampaigns()));
app.get('/api/outreach/campaigns/:id', (request, response) => {
  const detail = getOutreachCampaign(Number(request.params.id));
  if (!detail) return response.status(404).json({ error: 'کمپین یافت نشد.' });
  response.json(detail);
});
app.get('/api/outreach/blacklist', (_request, response) => response.json(listBlacklist()));
app.post('/api/outreach/blacklist', async (request, response) => {
  try {
    const entry = addToBlacklist(String(request.body?.phone ?? ''), String(request.body?.reason ?? ''), String(request.body?.source ?? 'manual'));
    await persistDatabase();
    response.status(201).json(entry);
  } catch (error) {
    response.status(400).json({ error: error instanceof Error ? error.message : 'ثبت در لیست سیاه انجام نشد.' });
  }
});
app.delete('/api/outreach/blacklist/:phone', async (request, response) => {
  const removed = removeFromBlacklist(String(request.params.phone ?? ''));
  if (removed) await persistDatabase();
  response.status(removed ? 200 : 404).json({ ok: removed });
});
app.post('/api/outreach/campaigns', (request, response) => {
  try {
    const body = request.body ?? {};
    const result = createOutreachCampaign({
      name: String(body.name ?? ''),
      platform: body.platform as MessengerPlatform,
      templateBody: String(body.templateBody ?? ''),
      recipients: Array.isArray(body.recipients) ? body.recipients : [],
      minDelayMs: body.minDelayMs,
      maxDelayMs: body.maxDelayMs,
      batchSize: body.batchSize,
      batchPauseMs: body.batchPauseMs,
      dailyLimit: body.dailyLimit,
      firstMessageApproved: body.firstMessageApproved === true,
    });
    if (body.autoStart === true) {
      startOutreachCampaign(result.campaign.id);
    }
    response.status(201).json({ ...getOutreachCampaign(result.campaign.id), blacklistedCount: result.blacklistedCount });
  } catch (error) {
    response.status(400).json({ error: error instanceof Error ? error.message : 'ساخت کمپین انجام نشد.' });
  }
});
app.post('/api/outreach/campaigns/:id/approve', async (request, response) => {
  const id = Number(request.params.id);
  const existing = getOutreachCampaign(id);
  if (!existing) return response.status(404).json({ error: 'کمپین یافت نشد.' });
  const itemIds = Array.isArray(request.body?.itemIds) ? request.body.itemIds.map(Number).filter(Number.isFinite) : undefined;
  const approvedCount = approveOutreachItems(id, itemIds);
  await persistDatabase();
  response.json({ ...getOutreachCampaign(id), approvedCount });
});
app.post('/api/outreach/campaigns/:id/start', (request, response) => {
  try {
    const id = Number(request.params.id);
    startOutreachCampaign(id);
    response.json(getOutreachCampaign(id));
  } catch (error) {
    response.status(400).json({ error: error instanceof Error ? error.message : 'شروع کمپین ممکن نشد.' });
  }
});
app.post('/api/outreach/campaigns/:id/pause', (request, response) => {
  const id = Number(request.params.id);
  if (!pauseOutreachCampaign(id)) return response.status(404).json({ error: 'کمپین یافت نشد.' });
  response.json(getOutreachCampaign(id));
});
app.post('/api/outreach/campaigns/:id/cancel', (request, response) => {
  const id = Number(request.params.id);
  if (!cancelOutreachCampaign(id)) return response.status(404).json({ error: 'کمپین یافت نشد.' });
  response.json(getOutreachCampaign(id));
});
app.post('/api/outreach/campaigns/:id/retry-failed', (request, response) => {
  const id = Number(request.params.id);
  if (!retryFailedOutreachItems(id)) return response.status(404).json({ error: 'کمپین یافت نشد.' });
  response.json(getOutreachCampaign(id));
});
app.post('/api/outreach/campaigns/:id/items/:itemId/skip', (request, response) => {
  const id = Number(request.params.id);
  if (!skipOutreachItem(id, Number(request.params.itemId))) return response.status(404).json({ error: 'ردیف قابل رد کردن یافت نشد.' });
  response.json(getOutreachCampaign(id));
});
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
    'https://web.whatsapp.com/',
    'https://web.telegram.org/k/',
    'https://web.eitaa.com/',
    'https://web.bale.ai/',
    'https://web.rubika.ir/',
  ]);
  if (!allowedTargets.has(target)) {
    return response.status(400).json({ error: 'آدرس انتخاب‌شده مجاز نیست.' });
  }
  const chromeBinary = process.env.LEAD_RADAR_CHROME_PATH;
  if (process.platform === 'win32') {
    const cmd = chromeBinary && existsSync(chromeBinary) ? chromeBinary : 'chrome.exe';
    try {
      const child = spawn(cmd, [target], { detached: true, stdio: 'ignore', windowsHide: false });
      child.on('error', () => {
        execFile('cmd.exe', ['/c', 'start', '', target], { windowsHide: true }, () => {});
      });
      child.unref();
    } catch {
      execFile('cmd.exe', ['/c', 'start', '', target], { windowsHide: true }, () => {});
    }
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
  try{
    const contacts=businessContactExportAds(db,{source:String(request.query.source||''),city:String(request.query.city||''),search:String(request.query.search||'')});
    const gate=evaluatePlanExportLimit(contacts.length,request.query as Record<string,unknown>);
    if(!gate.allowed)return response.status(gate.status).json(gate);
    const out=gate.sliceTo!==null?contacts.slice(0,gate.sliceTo):contacts;
    response.setHeader('content-type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');response.setHeader('content-disposition','attachment; filename="lead-radar-business.xlsx"');response.send(await adsWorkbook(out,'تماس‌های عمومی کسب‌وکارها'));
  }catch(error){response.status(400).json({error:error instanceof Error?error.message:'خروجی ساخته نشد.'});}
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
  try{const target=new URL(companionBase+'/api'+request.url);const result=await fetch(target,{method:request.method,headers:companionHeaders(),body:['GET','HEAD'].includes(request.method)?undefined:JSON.stringify(request.body??{}),signal:AbortSignal.timeout(60000)});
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
    const maxPages = Math.max(1, Math.min(isVercel ? 7 : 50, Number(body.maxPages ?? (isVercel ? 7 : config.maxPagesPerJob))));
    const delayMs = Math.max(15_000, Math.min(60_000, Number(body.delayMs ?? config.crawlDelayMs)));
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
  const projectId = request.query.projectId ? parseClampedInt(request.query.projectId, 0, 1, 1_000_000_000) || undefined : undefined;
  const campaignId = request.query.campaignId ? parseClampedInt(request.query.campaignId, 0, 1, 1_000_000_000) || undefined : undefined;
  response.json(enrichBusinessLeads(db,listLeads({ projectId, campaignId, search: String(request.query.search ?? ''), status: request.query.status ? String(request.query.status) : undefined, limit: parseClampedInt(request.query.limit, 300, 1, 100_000) })));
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

app.get('/api/export.csv', (request, response) => {
  const projectId = request.query.projectId ? Number(request.query.projectId) : undefined;
  const rows = listLeads({ projectId, excludeDemo: request.query.includeDemo !== '1', limit: 100_000 });
  const gate = evaluatePlanExportLimit(rows.length, request.query as Record<string, unknown>);
  if (!gate.allowed) return response.status(gate.status).json(gate);
  sendCsv(response, gate.sliceTo !== null ? rows.slice(0, gate.sliceTo) : rows, 'lead-radar');
});
app.get('/api/export/all.xlsx',async(request,response)=>{
  try {
    const count=Number((db.prepare('SELECT COUNT(*) n FROM leads').get() as {n:number}).n);
    if(count>100000)throw new Error('بانک منابع عمومی بیش از سقف خروجی یکجا است؛ خروجی ناقص ساخته نشد.');
    const excludeDemo = request.query.includeDemo !== '1';
    const groups=[{origin:'بانک محلی تماس‌های عمومی',ads:enrichBusinessLeads(db,listLeads({excludeDemo,limit:100000})).map(lead=>({...lead,topic:lead.category,region:lead.address||'',price:'',description:lead.description||'',note:'',saved_at:lead.discoveredAt,contact_source:lead.contactSource||'public-html',website:lead.website||'',address:lead.address||'',verified_at:lead.verifiedAt||'',provenance:JSON.stringify(lead.provenance||[])}))},{origin:'بانک محلی افزونه',ads:db.prepare('SELECT * FROM captured_ads ORDER BY saved_at DESC').all() as unknown as ExportAd[]}];
    if(request.query.includeCompanion==='1'){
      groups.push({origin:'مرورگر محلی',ads:await companionExportAds()});
    }
    const combined=combineExportAds(groups);
    const gate=evaluatePlanExportLimit(combined.length,request.query as Record<string,unknown>);
    if(!gate.allowed)return response.status(gate.status).json(gate);
    const finalRows=gate.sliceTo!==null?combined.slice(0,gate.sliceTo):combined;
    const bytes=await adsWorkbook(finalRows,'خروجی کلی تمام بانک‌ها', { includeSummary: true });
    response.setHeader('content-type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');response.setHeader('content-disposition','attachment; filename="lead-radar-all.xlsx"');response.send(bytes);
  }catch(error){response.status(503).json({error:error instanceof Error&&/خروجی|بانک|داده/.test(error.message)?error.message:'همراه محلی در دسترس نیست؛ آن را اجرا کن تا خروجی کلی کامل ساخته شود.'});}
});
app.get('/api/export.xlsx',async(request,response)=>{
  const leads=filterExportLeads(enrichBusinessLeads(db,listLeads({campaignId:request.query.campaignId?Number(request.query.campaignId):undefined,excludeDemo:request.query.includeDemo!=='1',limit:100000})),request.query);
  const gate=evaluatePlanExportLimit(leads.length,request.query as Record<string,unknown>);
  if(!gate.allowed)return response.status(gate.status).json(gate);
  const out=gate.sliceTo!==null?leads.slice(0,gate.sliceTo):leads;
  response.setHeader('content-type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');response.setHeader('content-disposition','attachment; filename="lead-radar.xlsx"');response.send(await adsWorkbook(out.map(lead=>({...lead,topic:lead.category,region:lead.address||'',price:'',description:lead.description||'',note:lead.note||'',saved_at:lead.discoveredAt,website:lead.website||'',address:lead.address||'',rating:lead.rating||'',review_count:lead.reviewCount||0,opening_hours:lead.openingHours||'',coordinates:lead.coordinates||'',email:lead.email||'',social_links:lead.socialLinks||'',contact_source:lead.contactSource||'public-html',verified_at:lead.verifiedAt||'',provenance:JSON.stringify(lead.provenance||[])})), 'بانک سرنخ‌ها', { includeSummary: request.query.summary === '1' }));
});

app.get('/api/campaigns/:id/export.csv', (request, response) => {
  const campaign = getCampaign(Number(request.params.id));
  if (!campaign) return response.status(404).json({ error: 'پویش پیدا نشد.' });
  const rows = listLeads({ campaignId: campaign.id, excludeDemo: request.query.includeDemo !== '1', limit: 100_000 });
  const gate = evaluatePlanExportLimit(rows.length, request.query as Record<string, unknown>);
  if (!gate.allowed) return response.status(gate.status).json(gate);
  sendCsv(response, gate.sliceTo !== null ? rows.slice(0, gate.sliceTo) : rows, `lead-radar-campaign-${campaign.id}`);
});

const webRoot = resolve('dist/web');
if (existsSync(webRoot)) {
  app.use(express.static(webRoot));
  app.get(/.*/, (_request, response) => response.sendFile(resolve(webRoot, 'index.html')));
}

app.use((error: Error & { status?: number; type?: string }, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
  if (error?.type === 'entity.parse.failed' || error?.status === 400) {
    return response.status(400).json({ error: 'بدنهٔ درخواست JSON نامعتبر است.' });
  }
  console.error(error);
  response.status(500).json({ error: 'خطای داخلی سرویس' });
});

if (!isVercel) {
  const server = app.listen(port, '127.0.0.1', () => {
    startBackupScheduler(() => db, backupDir, { intervalMs: 12 * 60 * 60 * 1000, maxRetention: 14 });
    console.log(`Lead Radar API: http://127.0.0.1:${port}`);
  });
  attachExtensionWebSocket(server);
  startAutoUpdateScheduler();
  startCloudRelayScheduler();
  let shuttingDown = false;
  stopDesktop = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopCloudflareTunnel();
    server.closeAllConnections?.();
    server.close(() => {
      try { db.close(); } catch { /* ignore */ }
      process.exit(0);
    });
  };
  process.once('SIGINT', () => stopDesktop());
  process.once('SIGTERM', () => stopDesktop());
  server.ref();
}

export default app;
