import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import GrowthStudioView from '../src/web/GrowthStudioView';

describe('Part 2 SSR UI checks', () => {
  it('renders GrowthStudioView Persian tabs for all Part 2 capabilities', () => {
    const html = renderToStaticMarkup(<GrowthStudioView initialTab="templates" />);
    for (const label of [
      'استودیو رشد و فروش',
      '۲۰ سرنخ داغ امروز',
      'ادغام تکراری‌ها',
      'مینی‌CRM و پیگیری',
      'الگوهای ایمن پیام',
      'قیف فروش و بازده',
      'پریست اصناف',
      'ایمپورت / اکسپورت پرو',
    ]) {
      expect(html).toContain(label);
    }
    expect(html).toContain('معرفی همکاری املاک');
  });
});
