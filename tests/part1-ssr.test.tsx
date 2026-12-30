import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import SourceHealthBanner from '../src/web/SourceHealthBanner';
import SystemHealthView from '../src/web/SystemHealthView';

describe('Part 1 SSR UI checks', () => {
  it('renders broken-source Persian alert banner with source name and redacted export button', () => {
    const html = renderToStaticMarkup(
      <SourceHealthBanner
        initialReport={{
          selectorRegistryVersion: '2026.12.v1',
          brokenSources: [
            {
              source: 'divar',
              label: 'دیوار',
              status: 'broken',
              selectorVersion: '2026.12.v1',
              lastSuccessAt: '2026-12-29T10:00:00.000Z',
              lastFailureAt: '2026-12-30T10:00:00.000Z',
              lastErrorCode: 'selector-mismatch',
              lastErrorMessage: 'ساختار صفحه تغییر کرده است',
              consecutiveFailures: 3,
            },
          ],
        }}
      />,
    );
    expect(html).toContain('اختلال در خوانش');
    expect(html).toContain('دیوار');
    expect(html).toContain('2026.12.v1');
    expect(html).toContain('گزارش عیب‌یابی (بدون شماره)');
  });

  it('renders all 7 health cards and redacted support bundle button in SystemHealthView', () => {
    const html = renderToStaticMarkup(
      <SystemHealthView
        initialHealth={{
          generatedAt: '2026-12-30T12:00:00.000Z',
          overall: 'warn',
          server: { status: 'ok', version: '4.0.0', nodeVersion: 'v22.0.0', platform: 'linux', uptimeSeconds: 120, memoryRssMb: 85.2 },
          companion: { status: 'warn', reachable: false, detail: 'در دسترس نیست' },
          extension: { status: 'ok', connected: true, version: '4.0.0', transport: 'websocket' },
          sources: { status: 'ok', healthy: 4, degraded: 0, broken: 0, unknown: 4 },
          license: { status: 'ok', valid: true, plan: 'pro', daysRemaining: 30, expiringSoon: false, enforced: true },
          disk: { status: 'ok', dbSizeMb: 1.5, freeMb: 12000, totalMb: 50000 },
          queue: { status: 'ok', activeJobs: 0, pendingJobs: 0, byStatus: {} },
        }}
      />,
    );
    for (const label of ['سرور محلی', 'همراه پیام‌رسان', 'افزونه کروم', 'منابع استخراج', 'وضعیت لایسنس', 'فضای دیسک و دیتابیس', 'صف اجرا', 'دانلود بسته پشتیبانی (بدون شماره)']) {
      expect(html).toContain(label);
    }
  });
});
