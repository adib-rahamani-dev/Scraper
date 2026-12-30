import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import ProTeamStudioView from '../src/web/ProTeamStudioView';

describe('Part 3 SSR UI checks', () => {
  it('renders ProTeamStudioView Persian tabs for all Pro/Team capabilities', () => {
    const html = renderToStaticMarkup(<ProTeamStudioView initialTab="team" />);
    for (const label of [
      'استودیو پرو و تیمی',
      'تیم و نقش‌ها',
      'رصد رقبا',
      'دستیار AI (اختیاری)',
      'اتوماسیون ایمن',
      'وب‌هوک و تقویم',
      'شعب و شهرها',
      'بدون همگام‌سازی ابری',
    ]) {
      expect(html).toContain(label);
    }
  });
});
