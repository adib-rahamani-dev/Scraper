import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { saveManualLead } from '../src/server/business-intake.js';

function createFixtureDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER,
      name TEXT NOT NULL,
      target_url TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'auto',
      city TEXT NOT NULL DEFAULT '',
      keywords TEXT NOT NULL DEFAULT '[]',
      max_pages INTEGER NOT NULL DEFAULT 25,
      delay_ms INTEGER NOT NULL DEFAULT 1500,
      status TEXT NOT NULL DEFAULT 'ready',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      run_id INTEGER,
      source TEXT NOT NULL,
      title TEXT NOT NULL,
      phone TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL,
      score INTEGER NOT NULL DEFAULT 50,
      status TEXT NOT NULL DEFAULT 'new',
      is_business INTEGER NOT NULL DEFAULT 0,
      discovered_at TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT ''
    );
  `);
  return db;
}

describe('v3.9.0 speed control & manual/quick capture', () => {
  it('saves and deduplicates manual leads with Iranian phone normalization', () => {
    const db = createFixtureDb();
    const first = saveManualLead(db, {
      title: 'کلینیک دندانپزشکی لبخند',
      phone: '021-88776655',
      note: 'تماس از سایت',
    });
    expect(first.duplicate).toBe(false);
    expect(first.phone).toBe('02188776655');
    expect(first.city).toBe('تهران');

    const second = saveManualLead(db, {
      title: 'کلینیک مهر',
      phone: '02188776655',
      city: 'تهران',
      note: 'یادداشت جدید',
    });
    expect(second.duplicate).toBe(true);
    expect(second.id).toBe(first.id);
  });

  it('rejects invalid phone numbers in manual capture', () => {
    const db = createFixtureDb();
    expect(() => saveManualLead(db, { title: 'فروشگاه تست', phone: '12345' })).toThrow();
  });

  describe('extension popup speed & quick capture UI', () => {
    let browser: Awaited<ReturnType<typeof chromium.launch>>;

    beforeAll(async () => {
      browser = await chromium.launch({ channel: 'chrome', headless: true });
    });

    afterAll(async () => {
      await browser?.close();
    });

    it('renders speed controls and quick capture controls without horizontal overflow', async () => {
      const context = await browser.newContext({ viewport: { width: 380, height: 640 }, deviceScaleFactor: 1 });
      const manifest = JSON.parse(readFileSync('extension/manifest.json', 'utf8'));
      const sentMessages: unknown[] = [];

      await context.route('**/*', route => {
        const name = new URL(route.request().url()).pathname.slice(1);
        if (['popup.html', 'popup.css', 'popup.js', 'update-check.js'].includes(name)) {
          return route.fulfill({
            contentType: name.endsWith('.html') ? 'text/html; charset=utf-8' : name.endsWith('.css') ? 'text/css' : 'application/javascript',
            body: readFileSync(resolve('extension', name), 'utf8'),
          });
        }
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ version: manifest.version, build: 'a'.repeat(64) }) });
      });

      await context.exposeFunction('__recordMsg', (msg: unknown) => sentMessages.push(msg));
      await context.addInitScript(version => {
        (globalThis as any).chrome = {
          runtime: {
            getManifest: () => ({ version }),
            getURL: (name: string) => 'https://lead-radar-ui.test/' + name,
            sendMessage: async (msg: unknown) => {
              await (globalThis as any).__recordMsg(msg);
              return { result: { ok: true } };
            },
          },
          storage: {
            local: {
              get: async () => ({
                leadRadarToken: 'a'.repeat(43),
                leadRadarEndpoint: 'http://127.0.0.1:4300',
                rateLimitConfig: { browserIntervalMs: 10000, hourlyBrowserLimit: 60, maxBrowserAds: 30 },
              }),
              remove: async () => {},
              set: async () => {},
            },
            onChanged: { addListener: () => {} },
          },
          permissions: { request: async () => false },
        };
      }, manifest.version);

      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.goto('https://lead-radar-ui.test/popup.html');

      await page.locator('#speed-section > summary').click();
      expect(await page.locator('#speed-form').isVisible()).toBe(true);
      await page.locator('.speed-preset[data-preset="standard"]').click();
      expect(sentMessages.some((m: any) => m?.action === 'configure-rate-limit' && m?.rateLimit?.browserIntervalMs === 30000)).toBe(true);

      await page.locator('#capture-section > summary').click();
      expect(await page.locator('#capture-active').isVisible()).toBe(true);
      expect(await page.locator('#toggle-auto-ad').isChecked()).toBe(false);

      expect(await page.evaluate(() => (globalThis as any).document.documentElement.scrollWidth <= (globalThis as any).innerWidth)).toBe(true);
      expect(errors).toEqual([]);
      await context.close();
    });
  });
});
