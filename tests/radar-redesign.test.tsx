import {expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import RadarWorkspace from '../src/web/RadarWorkspace';

it('keeps the icon-led search accessible and secondary tools closed by default',()=>{
  const markup=renderToStaticMarkup(<RadarWorkspace publicLeads={[]} campaignId={null} onPublicSearch={async()=>{}} onChanged={()=>{}}/>);
  expect(markup).toContain('چی پیدا کنیم؟');
  expect(markup).toContain('aria-label="موضوع"');
  expect(markup).toContain('aria-label="شهر"');
  expect(markup).toContain('aria-label="منبع جست‌وجو"');
  expect(markup).toContain('aria-pressed="true"');
  expect(markup).toContain('aria-label="توقف همه"');
  for(const tool of ['تنظیمات','ورود سایت‌ها','افزونه','منابع','پاک‌سازی','راهنما'])expect(markup).toContain(`aria-label="${tool}" aria-haspopup="dialog" aria-expanded="false"`);
  expect(markup).not.toContain('role="dialog"');
  expect(markup).not.toContain('مرورگر اجرا');
  expect(markup).not.toContain('دانلود آخرین افزونه');
  expect(markup).toContain('تنظیم اعلان و صدای کپچا');
  expect(markup).toContain('جزئیات خودکار');
  expect(markup).toContain('آگهی‌ها خودکار؛ تماس انتخابی');
  expect(markup).toContain('تماس عمومی مکان');
});
