import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-dir-'));
process.env.DATABASE_PATH = join(tempDir, 'dir.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('new public sources, adapter template & niche advisor (Item 23)', () => {
  it('enforces hard rate-limit floors on generic directory adapter template', async () => {
    const { createDirectoryAdapter } = await import('../src/server/directory-adapter-template.js');
    const adapter = createDirectoryAdapter({
      id: 'avval',
      labelFa: 'کتاب اول تست',
      allowedHosts: ['avval.ir'],
      minSpacingMs: 500, // attempt below floor
      maxPerHour: 999,   // attempt above cap
      cardSelector: '.biz-card',
      titleSelector: 'h2',
      phoneSelector: 'a[href^="tel:"]',
      addressSelector: '.addr',
    });
    expect(adapter.rateLimit.minSpacingMs).toBe(30_000);
    expect(adapter.rateLimit.maxPerHour).toBe(20);
    expect(adapter.canHandleUrl('https://avval.ir/business/123')).toBe(true);
    expect(adapter.canHandleUrl('https://evil.example/123')).toBe(false);

    const parsed = adapter.parseHtml(
      '<div class="biz-card"><h2>کلینیک تست</h2><a href="tel:02100001501">۰۲۱۰۰۰۰۱۵۰۱</a><span class="addr">تهران</span></div>',
      'https://avval.ir/search/clinic',
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.phones).toEqual(['02100001501']);
  });

  it('allows only public Instagram Business accounts and rejects personal accounts', async () => {
    const { extractPublicInstagramBusinessContact } = await import('../src/server/directory-adapter-template.js');
    expect(extractPublicInstagramBusinessContact({ handle: 'personal_user', bioText: '09000001502', isBusinessAccount: false }).ok).toBe(false);
    const biz = extractPublicInstagramBusinessContact({
      handle: '@shop_sample',
      bioText: 'سفارش: 09000001502 info@example.com',
      externalUrl: 'https://example.com',
      isBusinessAccount: true,
    });
    expect(biz.ok).toBe(true);
    expect(biz.contact?.phones).toEqual(['09000001502']);
    expect(biz.contact?.email).toBe('info@example.com');
  });

  it('suggests next compliant source in Persian by niche', async () => {
    const { suggestNextSourceByNiche } = await import('../src/server/directory-adapter-template.js');
    const sug = suggestNextSourceByNiche('کلینیک', ['google-maps']);
    expect(sug.recommended).toContain('neshan');
    expect(sug.recommended).not.toContain('google-maps');
    expect(sug.reasonFa).toContain('۲۰ درخواست در ساعت');
  });
});
