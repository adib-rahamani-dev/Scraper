import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import RetentionHubView from '../src/web/RetentionHubView';

describe('Part 4 SSR UI checks', () => {
  it('renders RetentionHubView Persian tabs for motivation, PWA, playbooks, compliance, and performance', () => {
    const html = renderToStaticMarkup(<RetentionHubView initialTab="motivation" />);
    for (const label of [
      'مرکز نگه‌داشت، موبایل و انطباق',
      'انگیزه و اهداف',
      'همراه موبایل (PWA)',
      'پلی‌بوک‌های محلی',
      'رضایت و حذف داده',
      'کارایی و حافظه',
    ]) {
      expect(html).toContain(label);
    }
  });
});
