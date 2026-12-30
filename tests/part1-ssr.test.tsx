import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import SourceHealthBanner from '../src/web/SourceHealthBanner';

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
});
