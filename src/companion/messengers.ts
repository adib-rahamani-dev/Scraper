import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import { MESSENGER_PLATFORMS, toInternational98, type MessengerPlatform } from '../shared/outreach.js';

const contexts = new Map<MessengerPlatform, BrowserContext>();
const launches = new Map<MessengerPlatform, Promise<BrowserContext>>();
const platformLocks = new Map<MessengerPlatform, Promise<void>>();

async function withPlatformLock<T>(platform: MessengerPlatform, fn: () => Promise<T>): Promise<T> {
  const prev = platformLocks.get(platform) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((res) => { release = res; });
  const tail = prev.then(() => gate, () => gate);
  platformLocks.set(platform, tail);
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (platformLocks.get(platform) === tail) platformLocks.delete(platform);
  }
}

export function parseMessengerPlatform(raw: string): MessengerPlatform {
  const found = MESSENGER_PLATFORMS.find((p) => p.id === raw);
  if (!found) throw new Error('پیام‌رسان انتخاب‌شده پشتیبانی نمی‌شود.');
  return found.id;
}

export function isMessengerOpen(platform: MessengerPlatform): boolean {
  return contexts.has(platform);
}

export async function openMessengerBrowser(platform: MessengerPlatform): Promise<BrowserContext> {
  const meta = MESSENGER_PLATFORMS.find((p) => p.id === platform)!;
  const existing = contexts.get(platform);
  if (existing) {
    const pages = existing.pages().filter((p) => !p.isClosed());
    const page = pages[0] ?? (await existing.newPage());
    if (!page.url() || page.url() === 'about:blank') {
      await page.goto(meta.url, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
    }
    await page.bringToFront().catch(() => {});
    return existing;
  }
  const inflight = launches.get(platform);
  if (inflight) return inflight;
  const task = (async () => {
    const profile = resolve(process.env.BROWSER_PROFILE_PATH || 'data/browser-profiles', `messenger-${platform}`);
    mkdirSync(profile, { recursive: true });
    let context: BrowserContext;
    try {
      context = await chromium.launchPersistentContext(profile, {
        channel: 'chrome',
        headless: false,
        viewport: null,
        args: ['--start-maximized'],
      });
    } catch {
      try {
        context = await chromium.launchPersistentContext(profile, {
          channel: 'msedge',
          headless: false,
          viewport: null,
          args: ['--start-maximized'],
        });
      } catch (err) {
        throw new Error(`مرورگر Chrome یا Edge پیدا نشد یا پروفایل پیام‌رسان باز است. ${String(err)}`);
      }
    }
    contexts.set(platform, context);
    context.on('close', () => contexts.delete(platform));
    const page = context.pages()[0] ?? (await context.newPage());
    if (!page.url() || page.url() === 'about:blank') {
      await page.goto(meta.url, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
    }
    await page.bringToFront().catch(() => {});
    return context;
  })();

  launches.set(platform, task);
  try {
    return await task;
  } finally {
    launches.delete(platform);
  }
}

export async function closeMessengerBrowser(platform: MessengerPlatform): Promise<void> {
  const inflight = launches.get(platform);
  if (inflight) {
    await inflight.catch(() => {});
  }
  const ctx = contexts.get(platform);
  contexts.delete(platform);
  if (ctx) {
    await ctx.close().catch(() => {});
  }
}

export async function closeAllMessengerBrowsers(): Promise<void> {
  const all = new Set<MessengerPlatform>([...contexts.keys(), ...launches.keys()]);
  await Promise.allSettled([...all].map((p) => closeMessengerBrowser(p)));
}

async function activeMessengerPage(platform: MessengerPlatform, autoOpen = false): Promise<Page | null> {
  let context = contexts.get(platform);
  if (!context && autoOpen) {
    context = await openMessengerBrowser(platform);
  }
  if (!context) return null;
  const openPages = context.pages().filter((p) => !p.isClosed());
  const meta = MESSENGER_PLATFORMS.find((p) => p.id === platform)!;
  const page = openPages[0] ?? (await context.newPage());
  if (!page.url() || page.url() === 'about:blank') {
    await page.goto(meta.url, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
  }
  return page;
}

export async function checkMessengerLogin(platform: MessengerPlatform): Promise<{
  platform: MessengerPlatform;
  open: boolean;
  state: 'signed-in' | 'needs-login' | 'not-open' | 'unknown';
  message: string;
}> {
  const page = await activeMessengerPage(platform, false);
  if (!page) {
    return { platform, open: false, state: 'not-open', message: 'مرورگر پیام‌رسان هنوز باز نشده است.' };
  }
  try {
    const state = await page.evaluate((p) => {
      const doc = (globalThis as unknown as { document: { querySelector: (s: string) => unknown } }).document;
      if (p === 'whatsapp') {
        if (doc.querySelector('#pane-side, [data-testid="chat-list"], [data-testid="chatlist-header"]')) return 'signed-in';
        if (doc.querySelector('[data-testid="qrcode"], canvas[aria-label*="Scan"], input[aria-label*="phone"]')) return 'needs-login';
        return 'unknown';
      }
      if (p === 'telegram') {
        if (doc.querySelector('.chatlist, #column-left .input-search, .chats-container')) return 'signed-in';
        if (doc.querySelector('.auth-image, .input-field-phone, canvas.qr-canvas')) return 'needs-login';
        return 'unknown';
      }
      if (p === 'eitaa') {
        if (doc.querySelector('.chatlist, #column-left, .chats-container, [data-testid="chat-list"]')) return 'signed-in';
        if (doc.querySelector('input[type="tel"], .auth-image, .login-container')) return 'needs-login';
        return 'unknown';
      }
      if (p === 'bale') {
        if (doc.querySelector('[class*="chat-list"], [class*="ConversationList"], [data-testid="conversation-list"], input[placeholder*="جستجو"]')) return 'signed-in';
        if (doc.querySelector('input[type="tel"], input[placeholder*="شماره"]')) return 'needs-login';
        return 'unknown';
      }
      if (p === 'rubika') {
        if (doc.querySelector('.chat-list, [class*="sidebar"], [class*="dialog-list"], input[placeholder*="جستجو"]')) return 'signed-in';
        if (doc.querySelector('input[type="tel"], input[placeholder*="شماره"]')) return 'needs-login';
        return 'unknown';
      }
      return 'unknown';
    }, platform);

    const messageMap = {
      'signed-in': 'وارد حساب پیام‌رسان شده‌اید و آمادهٔ ارسال است.',
      'needs-login': 'لطفاً ابتدا در پنجره بازشده وارد حساب کاربری خود شوید.',
      unknown: 'در حال بارگذاری یا نیاز به بررسی صفحه پیام‌رسان.',
    };
    return { platform, open: true, state, message: messageMap[state] };
  } catch {
    return { platform, open: true, state: 'unknown', message: 'وضعیت صفحه قابل خواندن نبود.' };
  }
}

export type MessengerSendResult = {
  status: 'sent' | 'not_registered' | 'needs_login' | 'rate_limited' | 'failed';
  message: string;
};

async function insertMultilineText(page: Page, selector: string, text: string): Promise<boolean> {
  const el = page.locator(selector).first();
  if ((await el.count()) === 0) return false;
  await el.click({ timeout: 5000 });
  await page.waitForTimeout(200);
  // Clear any leftover draft safely before typing
  await page.keyboard.press('Control+A').catch(() => {});
  await page.keyboard.press('Backspace').catch(() => {});
  await page.waitForTimeout(100);
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]) await page.keyboard.insertText(lines[i]!);
    if (i < lines.length - 1) {
      await page.keyboard.down('Shift');
      await page.keyboard.press('Enter');
      await page.keyboard.up('Shift');
    }
  }
  return true;
}

async function sendWhatsApp(page: Page, phone: string, text: string): Promise<MessengerSendResult> {
  const intl = toInternational98(phone);
  // Navigate without putting massive UTF-8 text into URL query string
  const targetUrl = `https://web.whatsapp.com/send?phone=${intl}`;
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 35_000 });

  const abortCtrl = new AbortController();
  const outcome = await Promise.race([
    page
      .locator('#main footer [contenteditable="true"], [data-testid="conversation-compose-box-input"], [data-testid="send"], button[aria-label="Send"], button[aria-label="ارسال"]')
      .first()
      .waitFor({ state: 'visible', timeout: 28_000 })
      .then(() => 'ready' as const),
    page
      .locator('[role="dialog"], [data-testid="popup-contents"]')
      .filter({ hasText: /Phone number shared via url is invalid|شماره تلفن.*نامعتبر|isn't on WhatsApp|در واتساپ.*نیست/i })
      .first()
      .waitFor({ state: 'visible', timeout: 28_000 })
      .then(() => 'invalid' as const),
    page
      .locator('[role="dialog"], [data-testid="popup-contents"]')
      .filter({ hasText: /account.*can't use WhatsApp|restricted|spam|مسدود|محدود/i })
      .first()
      .waitFor({ state: 'visible', timeout: 28_000 })
      .then(() => 'limited' as const),
    page
      .locator('[data-testid="qrcode"], canvas[aria-label*="Scan"]')
      .first()
      .waitFor({ state: 'visible', timeout: 28_000 })
      .then(() => 'login' as const),
  ]).catch(() => 'timeout' as const).finally(() => abortCtrl.abort());

  if (outcome === 'login') {
    return { status: 'needs_login', message: 'نشست واتساپ وب خارج شده است؛ دوباره QR کد را اسکن کنید.' };
  }
  if (outcome === 'limited') {
    return { status: 'rate_limited', message: 'هشدار محدودیت حساب واتساپ شناسایی شد؛ صف متوقف شد.' };
  }
  if (outcome === 'invalid') {
    await page.locator('[data-testid="popup-controls-ok"], button:has-text("OK"), button:has-text("تایید")').first().click().catch(() => {});
    return { status: 'not_registered', message: 'این شماره در واتساپ ثبت‌نام نکرده است.' };
  }
  if (outcome !== 'ready') {
    return { status: 'failed', message: 'پنجره گفت‌وگو در واتساپ وب بارگذاری نشد.' };
  }

  const inserted = await insertMultilineText(page, '#main footer [contenteditable="true"], [data-testid="conversation-compose-box-input"]', text);
  if (!inserted) {
    return { status: 'failed', message: 'کادر نوشتن پیام در واتساپ پیدا نشد.' };
  }

  await page.waitForTimeout(700 + Math.floor(Math.random() * 500));
  const sendBtn = page.locator('[data-testid="send"], button[aria-label="Send"], button[aria-label="ارسال"], span[data-icon="send"]').first();
  if ((await sendBtn.count()) > 0 && (await sendBtn.isVisible().catch(() => false))) {
    await sendBtn.click({ timeout: 5000 });
  } else {
    await page.keyboard.press('Enter');
  }
  await page.waitForTimeout(1500);
  return { status: 'sent', message: 'پیام در واتساپ وب ارسال شد.' };
}

async function sendTelegramLike(
  page: Page,
  platform: 'telegram' | 'eitaa',
  phone: string,
  text: string,
  recipientName: string,
): Promise<MessengerSendResult> {
  const intl = `+${toInternational98(phone)}`;
  const local = phone.startsWith('0') ? phone : `0${phone}`;
  const tailDigits = local.slice(-7);
  const label = platform === 'telegram' ? 'تلگرام' : 'ایتا';

  const status = await checkMessengerLogin(platform);
  if (status.state === 'needs-login') {
    return { status: 'needs_login', message: `ابتدا وارد حساب ${label} وب شوید.` };
  }

  // Always reset any previously open chat first so we NEVER send Recipient #2's message to Recipient #1!
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(250);
  let resolvedTarget = false;

  if (platform === 'telegram') {
    await page.goto(`https://web.telegram.org/k/#?tgaddr=${encodeURIComponent(`tg://resolve?phone=${intl.slice(1)}`)}`, {
      waitUntil: 'domcontentloaded',
      timeout: 20_000,
    }).catch(() => {});
    await page.waitForTimeout(2000);
    const alertText = await page.locator('.popup, .toast, [role="dialog"], [role="alert"]').first().innerText().catch(() => '');
    if (/not registered|not on telegram|کاربر.*ثبت نام نکرده|عضو.*نیست/i.test(alertText)) {
      await page.keyboard.press('Escape').catch(() => {});
      return { status: 'not_registered', message: `شماره در ${label} ثبت نشده است.` };
    }
    if (/FLOOD_WAIT|too many requests|محدودیت ارسال/i.test(alertText)) {
      return { status: 'rate_limited', message: `محدودیت موقت (Flood) در ${label} شناسایی شد؛ صف متوقف شد.` };
    }
    const headerText = await page.locator('.chat-info, .top .peer-title, .chat-header').first().innerText().catch(() => '');
    if (headerText && (headerText.replace(/\D/g, '').includes(tailDigits) || (recipientName && headerText.includes(recipientName)))) {
      resolvedTarget = true;
    }
  } else {
    // Navigate to root hash to close previous chat cleanly on Eitaa
    const rootUrl = page.url().split('#')[0] || 'https://web.eitaa.com/';
    if (page.url().includes('#')) {
      await page.goto(rootUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => {});
      await page.waitForTimeout(1000);
    }
  }

  // Strategy 1: Global search & strict match verification
  if (!resolvedTarget) {
    const searchInput = page.locator('.input-search input, input[placeholder*="Search"], input[placeholder*="جستجو"]').first();
    if ((await searchInput.count()) > 0) {
      await searchInput.click({ timeout: 5000 });
      await searchInput.fill('');
      await searchInput.fill(platform === 'telegram' ? intl : local);
      await page.waitForTimeout(1800);
      const candidates = page.locator('.search-group .chatlist-chat, .chatlist-chat');
      const count = Math.min(await candidates.count(), 5);
      for (let i = 0; i < count; i++) {
        const row = candidates.nth(i);
        const rowText = (await row.innerText().catch(() => '')).replace(/\D/g, '');
        if (rowText.includes(tailDigits)) {
          await row.click({ timeout: 5000 });
          await page.waitForTimeout(1000);
          resolvedTarget = true;
          break;
        }
      }
    }
  }

  // Strategy 2: Add Contact modal if not resolved yet
  if (!resolvedTarget) {
    const menuBtn = page.locator('.btn-menu-toggle, button[aria-label*="menu"], .sidebar-header button').first();
    if ((await menuBtn.count()) > 0) {
      await menuBtn.click().catch(() => {});
      await page.waitForTimeout(500);
      const contactsMenu = page.locator('text=/Contacts|مخاطبین/i').first();
      if ((await contactsMenu.count()) > 0) {
        await contactsMenu.click().catch(() => {});
        await page.waitForTimeout(700);
        const addBtn = page.locator('button.btn-circle, button[aria-label*="Add"], text=/Add Contact|افزودن مخاطب/i').first();
        if ((await addBtn.count()) > 0) {
          await addBtn.click().catch(() => {});
          await page.waitForTimeout(600);
          const phoneInput = page.locator('.popup input[type="tel"], .popup input[name*="phone"], .modal input[type="tel"]').first();
          const nameInput = page.locator('.popup input[type="text"], .modal input[type="text"]').first();
          if ((await phoneInput.count()) > 0) {
            if ((await nameInput.count()) > 0) await nameInput.fill(recipientName || local);
            await phoneInput.fill(intl);
            const saveBtn = page.locator('.popup button.btn-primary, .popup button:has-text("Add"), .popup button:has-text("افزودن"), .popup button:has-text("ذخیره")').first();
            if ((await saveBtn.count()) > 0) {
              await saveBtn.click().catch(() => {});
              await page.waitForTimeout(1800);
              const modalText = await page.locator('.popup, .toast, [role="dialog"], [role="alert"]').first().innerText().catch(() => '');
              if (/not registered|not on telegram|کاربر.*ثبت نام نکرده|عضو.*نیست/i.test(modalText)) {
                await page.keyboard.press('Escape').catch(() => {});
                return { status: 'not_registered', message: `شماره در ${label} ثبت نشده است.` };
              }
              if (/FLOOD_WAIT|too many requests|محدودیت ارسال/i.test(modalText)) {
                return { status: 'rate_limited', message: `محدودیت موقت (Flood) در ${label} شناسایی شد؛ صف متوقف شد.` };
              }
              const headerText = await page.locator('.chat-info, .top .peer-title, .chat-header').first().innerText().catch(() => '');
              if (headerText && (headerText.replace(/\D/g, '').includes(tailDigits) || (recipientName && headerText.includes(recipientName)))) {
                resolvedTarget = true;
              }
            }
          }
        }
      }
    }
  }

  if (!resolvedTarget) {
    await page.keyboard.press('Escape').catch(() => {});
    return { status: 'not_registered', message: `چت منطبق با شماره ${local} در ${label} تأیید نشد؛ برای جلوگیری از ارسال اشتباه متوقف شد.` };
  }

  const inserted = await insertMultilineText(page, '.input-message-input[contenteditable="true"], [contenteditable="true"][role="textbox"], textarea', text);
  if (!inserted) {
    return { status: 'not_registered', message: `کادر پیام برای این شماره در ${label} باز نشد.` };
  }

  await page.waitForTimeout(600 + Math.floor(Math.random() * 500));
  const sendBtn = page.locator('.btn-send, button[aria-label*="Send"], button[aria-label*="ارسال"]').first();
  if ((await sendBtn.count()) > 0 && (await sendBtn.isVisible().catch(() => false))) {
    await sendBtn.click({ timeout: 5000 });
  } else {
    await page.keyboard.press('Enter');
  }
  await page.waitForTimeout(1200);
  return { status: 'sent', message: `پیام در ${label} وب ارسال شد.` };
}

async function sendIranianWebMessenger(
  page: Page,
  platform: 'bale' | 'rubika',
  phone: string,
  text: string,
): Promise<MessengerSendResult> {
  const label = platform === 'bale' ? 'بله' : 'روبیکا';
  const local = phone.startsWith('0') ? phone : `0${phone}`;
  const tailDigits = local.slice(-7);
  const status = await checkMessengerLogin(platform);
  if (status.state === 'needs-login') {
    return { status: 'needs_login', message: `ابتدا وارد حساب ${label} وب شوید.` };
  }

  // Close active chat so we NEVER send into the previous recipient's conversation
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(250);

  const searchInput = page.locator('input[type="search"], input[placeholder*="جستجو"], input[placeholder*="Search"]').first();
  if ((await searchInput.count()) === 0) {
    return { status: 'failed', message: `کادر جست‌وجوی مخاطب در ${label} وب پیدا نشد.` };
  }

  await searchInput.click({ timeout: 5000 });
  await searchInput.fill('');
  await searchInput.fill(local);
  await page.waitForTimeout(1800);

  const alertText = await page.locator('[role="dialog"], [role="alert"], .toast').first().innerText().catch(() => '');
  if (/محدودیت|بیش از حد|rate limit|too many/i.test(alertText)) {
    return { status: 'rate_limited', message: `محدودیت موقت ارسال در ${label} شناسایی شد؛ صف متوقف شد.` };
  }

  // Require an exact phone match inside search results (never fall through to an open chat!)
  const candidates = page.locator('[class*="chat-item"], [class*="dialog"], [class*="contact"], [role="listitem"]');
  const count = Math.min(await candidates.count(), 8);
  let matched = false;
  for (let i = 0; i < count; i++) {
    const row = candidates.nth(i);
    const digits = (await row.innerText().catch(() => '')).replace(/\D/g, '');
    if (digits.includes(tailDigits)) {
      await row.click({ timeout: 5000 });
      await page.waitForTimeout(1000);
      matched = true;
      break;
    }
  }

  if (!matched) {
    return { status: 'not_registered', message: `گفت‌وگوی منطبق با شماره ${local} در ${label} یافت نشد؛ برای جلوگیری از ارسال اشتباه پیامی ارسال نشد.` };
  }

  const inserted = await insertMultilineText(page, '[contenteditable="true"], textarea[placeholder*="پیام"], textarea', text);
  if (!inserted) {
    return { status: 'not_registered', message: `کادر نوشتن پیام در ${label} باز نشد.` };
  }

  await page.waitForTimeout(700 + Math.floor(Math.random() * 500));
  const sendBtn = page.locator('button[aria-label*="ارسال"], button[aria-label*="Send"], button[title*="ارسال"], button[title*="Send"]').first();
  if ((await sendBtn.count()) > 0 && (await sendBtn.isVisible().catch(() => false))) {
    await sendBtn.click({ timeout: 5000 });
  } else {
    await page.keyboard.press('Enter');
  }
  await page.waitForTimeout(1200);
  return { status: 'sent', message: `پیام در ${label} وب ارسال شد.` };
}

export async function sendMessengerMessage(params: {
  platform: MessengerPlatform;
  phone: string;
  message: string;
  title?: string;
}): Promise<MessengerSendResult> {
  return await withPlatformLock(params.platform, async () => {
    const page = await activeMessengerPage(params.platform, true);
    if (!page) {
      return { status: 'failed', message: 'پنجره پیام‌رسان آماده نشد.' };
    }
    await page.bringToFront().catch(() => {});

    if (params.platform === 'whatsapp') {
      return await sendWhatsApp(page, params.phone, params.message);
    }
    if (params.platform === 'telegram' || params.platform === 'eitaa') {
      return await sendTelegramLike(page, params.platform, params.phone, params.message, params.title || '');
    }
    return await sendIranianWebMessenger(page, params.platform, params.phone, params.message);
  });
}
