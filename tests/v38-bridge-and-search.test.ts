import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect as netConnect, type Socket } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { worker } from './helpers/extension-worker.js';

process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), 'lead-radar-v38-')), 'test.db');

const { db, createProject, createRun, insertLead, listLeads } = await import('../src/server/db.js');
const { issueExtensionToken, saveCapturedBatch, listCapturedAds } = await import('../src/server/cloud-capture.js');
const { attachExtensionWebSocket, getBridgeSnapshot, isBridgeActionAllowed, sendBridgeCommand } = await import('../src/server/extension-bridge.js');

function encodeClientTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  const mask = randomBytes(4);
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(6);
    header[0] = 0x81;
    header[1] = 0x80 | len;
    mask.copy(header, 2);
  } else {
    header = Buffer.alloc(8);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
    mask.copy(header, 4);
  }
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) masked[i] = payload[i]! ^ mask[i & 3]!;
  return Buffer.concat([header, masked]);
}

function decodeServerTextFrame(buf: Buffer): { text: string; bytesConsumed: number } | null {
  if (buf.length < 2) return null;
  const len = buf[1]! & 0x7f;
  let offset = 2;
  let payloadLen = len;
  if (len === 126) {
    if (buf.length < 4) return null;
    payloadLen = buf.readUInt16BE(2);
    offset = 4;
  }
  if (buf.length < offset + payloadLen) return null;
  return {
    text: buf.subarray(offset, offset + payloadLen).toString('utf8'),
    bytesConsumed: offset + payloadLen,
  };
}

describe('v3.8 desktop-to-Chrome WebSocket bridge & search normalization', () => {
  const server = createServer((_req, res) => { res.statusCode = 404; res.end(); });
  let port = 0;
  let clientSocket: Socket | null = null;

  beforeAll(async () => {
    attachExtensionWebSocket(server);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    port = typeof addr === 'object' && addr ? addr.port : 0;
  });

  afterAll(() => {
    clientSocket?.destroy();
    server.close();
  });

  it('rejects disallowed actions and disconnected bridge commands', async () => {
    expect(isBridgeActionAllowed('status')).toBe(true);
    expect(isBridgeActionAllowed('search')).toBe(true);
    expect(isBridgeActionAllowed('evil-shell')).toBe(false);
    await expect(sendBridgeCommand('evil-shell')).rejects.toThrow('مجاز نیست');
    await expect(sendBridgeCommand('status')).rejects.toThrow('متصل نیست');
  });

  it('connects an authenticated Chrome extension over WebSocket and relays commands', async () => {
    const { token } = issueExtensionToken();
    const wsKey = randomBytes(16).toString('base64');
    const expectedAccept = createHash('sha1').update(`${wsKey}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');

    let incoming = Buffer.alloc(0);
    let handshakeDone = false;

    await new Promise<void>((resolve, reject) => {
      const sock = netConnect(port, '127.0.0.1', () => {
        sock.write(
          `GET /api/extension/ws?token=${encodeURIComponent(token)} HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${port}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${wsKey}\r\n` +
          `Sec-WebSocket-Version: 13\r\n\r\n`
        );
      });
      clientSocket = sock;
      sock.on('error', reject);
      sock.on('data', (chunk: Buffer) => {
        incoming = Buffer.concat([incoming, chunk]);
        if (!handshakeDone) {
          const idx = incoming.indexOf('\r\n\r\n');
          if (idx < 0) return;
          const head = incoming.subarray(0, idx).toString('utf8');
          incoming = incoming.subarray(idx + 4);
          expect(head).toContain('101 Switching Protocols');
          expect(head).toContain(expectedAccept);
          handshakeDone = true;
          sock.write(encodeClientTextFrame(JSON.stringify({
            type: 'hello',
            version: '3.8.0',
            capabilities: ['desktop-bridge', 'rate-limit-sync'],
            status: { connected: true },
          })));
          setTimeout(resolve, 30);
          return;
        }
        const frame = decodeServerTextFrame(incoming);
        if (!frame) return;
        incoming = incoming.subarray(frame.bytesConsumed);
        const msg = JSON.parse(frame.text);
        if (msg.type === 'bridge-command') {
          sock.write(encodeClientTextFrame(JSON.stringify({
            type: 'bridge-response',
            id: msg.id,
            result: { pong: true, echoAction: msg.action, topic: msg.payload?.topic },
          })));
        }
      });
    });

    const snap = getBridgeSnapshot();
    expect(snap.connected).toBe(true);
    expect(snap.version).toBe('3.8.0');
    expect(snap.capabilities).toContain('desktop-bridge');

    const res = await sendBridgeCommand('search', { topic: 'کابینت' });
    expect(res).toEqual({ pong: true, echoAction: 'search', topic: 'کابینت' });
    clientSocket?.end();
    clientSocket?.destroy();
    for (let i = 0; i < 20 && getBridgeSnapshot().connected; i++) {
      await new Promise(r => setTimeout(r, 20));
    }
    expect(getBridgeSnapshot().connected).toBe(false);
  });

  it('normalizes Persian/Arabic characters and digits in lead and captured-ad queries', () => {
    const project = createProject({ name: 'تست نرمال‌سازی', targetUrl: 'https://example.ir', source: 'generic', city: 'تهران', keywords: [], maxPages: 5, delayMs: 2000 });
    const run = createRun(project.id);
    insertLead({ projectId: project.id, runId: run.id, source: 'generic', title: 'تولیدی کیف چرمی', phone: '09123456789', city: 'تهران', category: 'کیف', url: 'https://example.ir/bag-1', score: 90, isBusiness: true });

    expect(listLeads({ search: 'توليدي كیف' })).toHaveLength(1);
    expect(listLeads({ search: '۰۹۱۲۳۴۵' })).toHaveLength(1);

    saveCapturedBatch('divar', [{ title: 'تعمیرگاه تخصصی خودرو', url: 'https://divar.ir/v/car-fix/1', city: 'تهران' }], 'search');
    expect(listCapturedAds({ search: 'تعميرگاه' })).toHaveLength(1);
  });

  it('exposes desktop-bridge capability in extension worker status', async () => {
    const w = worker();
    const res = await w.send({ action: 'status' }, { id: 'test', url: 'chrome-extension://test/popup.html' });
    expect(res.result.capabilities).toContain('desktop-bridge');
    expect(res.result.capabilities).toContain('rate-limit-sync');
  });
});
