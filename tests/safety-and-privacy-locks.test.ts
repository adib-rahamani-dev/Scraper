import { rmSync } from 'node:fs';
import express from 'express';
import { afterAll, describe, expect, it, vi } from 'vitest';

const isolatedDir = vi.hoisted(() => {
  const { mkdtempSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'lr-safety-locks-'));
  process.env.DATABASE_PATH = join(dir, 'test.db');
  return dir;
});

import {
  BROWSER_INTERVAL_MS,
  HOURLY_BROWSER_LIMIT,
  MAX_BROWSER_ADS,
  MIN_PUBLIC_CRAWL_DELAY_MS,
  getConfiguredBrowserInterval,
  getConfiguredHourlyLimit,
  getConfiguredMaxBrowserAds,
  setConfiguredBrowserInterval,
  setConfiguredHourlyLimit,
  setConfiguredMaxBrowserAds,
} from '../src/shared/browser-rate-limit.js';
import { isBridgeActionAllowed, isRemoteBridgeActionAllowed } from '../src/server/extension-bridge.js';
import { saveRateLimitConfig, db } from '../src/server/db.js';
import {
  addToBlacklist,
  approveOutreachItems,
  createOutreachCampaign,
  ensureOutreachSchema,
  getOutreachCampaign,
  isPhoneBlacklisted,
  listBlacklist,
  removeFromBlacklist,
} from '../src/server/outreach-db.js';
import { startOutreachCampaign } from '../src/server/outreach-worker.js';
import { getCloudRelayConfig, saveCloudRelayConfig } from '../src/server/cloud-relay.js';
import { installAgentApi, rotateAgentApiKey, setAgentApiEnabled } from '../src/server/agent-api.js';

describe('A1 & A4 hard-locked safety and privacy guardrails', () => {
  afterAll(() => {
    try { db.close(); } catch { /* ignore */ }
    rmSync(isolatedDir, { recursive: true, force: true });
  });

  it('locks browser rate limits to min 30s, max 20/hr, max 20 ads/run and public HTML crawl to min 15s', () => {
    expect(BROWSER_INTERVAL_MS).toBe(30_000);
    expect(HOURLY_BROWSER_LIMIT).toBe(20);
    expect(MAX_BROWSER_ADS).toBe(20);
    expect(MIN_PUBLIC_CRAWL_DELAY_MS).toBe(15_000);

    setConfiguredBrowserInterval(2_000);
    setConfiguredHourlyLimit(200);
    setConfiguredMaxBrowserAds(99);
    expect(getConfiguredBrowserInterval()).toBeGreaterThanOrEqual(30_000);
    expect(getConfiguredHourlyLimit()).toBeLessThanOrEqual(20);
    expect(getConfiguredMaxBrowserAds()).toBeLessThanOrEqual(20);

    const cfg = saveRateLimitConfig({
      browserIntervalMs: 1_000,
      hourlyBrowserLimit: 500,
      maxBrowserAds: 100,
      crawlDelayMs: 1_000,
      maxConcurrency: 8,
      maxPagesPerJob: 200,
    });
    expect(cfg.browserIntervalMs).toBe(30_000);
    expect(cfg.hourlyBrowserLimit).toBe(20);
    expect(cfg.maxBrowserAds).toBe(20);
    expect(cfg.crawlDelayMs).toBe(15_000);
    expect(cfg.maxConcurrency).toBe(2);
    expect(cfg.maxPagesPerJob).toBe(50);

    expect(isBridgeActionAllowed('reset-rate-limit')).toBe(false);
    expect(isRemoteBridgeActionAllowed('reset-rate-limit')).toBe(false);
  });

  it('enforces opt-out blacklist and mandatory human approval for first message', () => {
    ensureOutreachSchema();
    const blockedPhone = '09120009988';
    const freshPhone = '09120007766';

    addToBlacklist(blockedPhone, 'لغو اشتراک آزمایشی', 'manual');
    expect(isPhoneBlacklisted(blockedPhone)).toBe(true);
    expect(listBlacklist().some((b) => b.phone === blockedPhone)).toBe(true);

    const created = createOutreachCampaign({
      name: 'Safety Gate Test',
      platform: 'whatsapp',
      templateBody: 'سلام {نام}',
      recipients: [
        { phone: blockedPhone, title: 'لغوشده' },
        { phone: freshPhone, title: 'جدید' },
      ],
      minDelayMs: 2_000, // should clamp to 18_000
      dailyLimit: 500, // should clamp to 80
      firstMessageApproved: false,
    });

    expect(created.blacklistedCount).toBe(1);
    expect(created.campaign.minDelayMs).toBe(18_000);
    expect(created.campaign.dailyLimit).toBe(80);
    const blockedItem = created.items.find((i) => i.phone === blockedPhone)!;
    expect(blockedItem.status).toBe('skipped');
    expect(blockedItem.errorMessage).toContain('لیست سیاه');

    // Must refuse to start without human approval for first message
    expect(() => startOutreachCampaign(created.campaign.id)).toThrow('تأیید انسانی');

    // Approve items explicitly
    expect(approveOutreachItems(created.campaign.id)).toBe(1);
    const afterApprove = getOutreachCampaign(created.campaign.id)!;
    expect(afterApprove.items.find((i) => i.phone === freshPhone)?.approvedByHuman).toBe(true);

    expect(removeFromBlacklist(blockedPhone)).toBe(true);
    expect(isPhoneBlacklisted(blockedPhone)).toBe(false);
  });

  it('keeps Cloud Relay strictly opt-in and requires explicit privacy consent', () => {
    expect(getCloudRelayConfig().enabled).toBe(false);
    expect(() => saveCloudRelayConfig({ enabled: true, cloudApiKey: 'lr_cloud_test' })).toThrow('حریم خصوصی');

    const enabled = saveCloudRelayConfig({
      enabled: true,
      privacyConsentAccepted: true,
      cloudApiKey: 'lr_cloud_test',
    });
    expect(enabled.enabled).toBe(true);
    expect(enabled.privacyConsentAccepted).toBe(true);
    expect(enabled.privacyConsentAt).toBeTruthy();

    saveCloudRelayConfig({ enabled: false, privacyConsentAccepted: false });
    expect(getCloudRelayConfig().enabled).toBe(false);
  });

  it('blocks blacklisted numbers and unapproved first messages on Agent API /outreach/send-one', async () => {
    ensureOutreachSchema();
    const blocked = '09350004455';
    addToBlacklist(blocked, 'opt-out', 'manual');

    setAgentApiEnabled(true);
    const { apiKey } = rotateAgentApiKey();
    const app = express();
    app.use(express.json());
    installAgentApi(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((r) => server.once('listening', r));
    const { port } = server.address() as { port: number };
    const headers = { Authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' };

    try {
      const blRes = await fetch(`http://127.0.0.1:${port}/api/v1/outreach/send-one`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ platform: 'whatsapp', phone: blocked, message: 'سلام', firstMessageApproved: true }),
      });
      expect(blRes.status).toBe(403);

      const unapprovedRes = await fetch(`http://127.0.0.1:${port}/api/v1/outreach/send-one`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ platform: 'whatsapp', phone: '09123334455', message: 'سلام' }),
      });
      expect(unapprovedRes.status).toBe(400);
    } finally {
      setAgentApiEnabled(false);
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
