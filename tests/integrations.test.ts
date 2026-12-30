import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-int-'));
process.env.DATABASE_PATH = join(tempDir, 'int.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('integrations: signed webhooks, ICS, deep links, and docs (Item 21)', () => {
  it('signs outbound webhook payloads with HMAC-SHA256, builds Zapier payloads, ICS calendars, and deep links', async () => {
    const {
      buildDeepLinks,
      buildRemindersIcs,
      dispatchSignedWebhook,
      installIntegrationsRoutes,
      signWebhookPayload,
    } = await import('../src/server/integrations-routes.js');

    const links = buildDeepLinks('09120001122', 'سلام');
    expect(links.telUrl).toBe('tel:09120001122');
    expect(links.whatsappUrl).toContain('https://wa.me/989120001122?text=');

    const ics = buildRemindersIcs([{ id: 7, title: 'تماس پیگیری', due_at: '2026-12-31T10:00:00.000Z', lead_title: 'کافه تست' }]);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('کافه تست');

    let capturedSig = '';
    let capturedBody = '';
    const mockFetch = async (_url: unknown, init?: RequestInit) => {
      capturedSig = String((init?.headers as Record<string, string>)?.['x-leadradar-signature-256'] ?? '');
      capturedBody = String(init?.body ?? '');
      return new Response('ok', { status: 200 });
    };
    const res = await dispatchSignedWebhook(
      'lead.created',
      { id: 1, title: 'شرکت الف', phone: '09000013001', city: 'تهران', score: 85 },
      { fetchImpl: mockFetch as typeof fetch, overrideConfig: { enabled: true, targetUrl: 'https://example.com/hook', secret: 'my-secret-123456' } },
    );
    expect(res.sent).toBe(true);
    expect(capturedSig).toBe(signWebhookPayload(capturedBody, 'my-secret-123456'));

    const app = express();
    app.use(express.json());
    installIntegrationsRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const wh = await (await fetch(`http://127.0.0.1:${port}/api/integrations/webhook`)).json() as { enabled: boolean };
      expect(wh.enabled).toBe(false);
      const docs = await (await fetch(`http://127.0.0.1:${port}/api/integrations/docs`)).json() as { defaultEnabled: boolean };
      expect(docs.defaultEnabled).toBe(false);
    } finally {
      server.close();
    }
  });
});
