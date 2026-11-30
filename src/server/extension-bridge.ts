import { createHash } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { validExtensionToken } from './cloud-capture.js';

type PendingCommand = {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export type BridgeSnapshot = {
  connected: boolean;
  transport: 'websocket' | 'none';
  version: string;
  capabilities: string[];
  connectedAt: string | null;
  lastHeartbeatAt: string | null;
  status: Record<string, unknown> | null;
};

const ALLOWED_BRIDGE_ACTIONS = new Set([
  'status',
  'login-status',
  'login',
  'search',
  'reveal-contact',
  'capture-business',
  'stop',
  'resume',
  'focus',
  'focus-contact',
  'clear-contact-alert',
  'options',
  'configure-rate-limit',
  'rate-limit-status',
  'reset-rate-limit',
  'update-check',
  'update-apply',
  'update-status',
]);

let activeSocket: Duplex | null = null;
let extensionVersion = '';
let extensionCapabilities: string[] = [];
let connectedAt: string | null = null;
let lastHeartbeatAt: string | null = null;
let lastStatus: Record<string, unknown> | null = null;
const pending = new Map<string, PendingCommand>();

function clearActiveSocket(socket: Duplex) {
  if (activeSocket !== socket) return;
  activeSocket = null;
  connectedAt = null;
  for (const [id, entry] of pending.entries()) {
    clearTimeout(entry.timer);
    pending.delete(id);
    entry.reject(new Error('ارتباط زنده با افزونهٔ Chrome قطع شد؛ اتصال دوباره بررسی می‌شود.'));
  }
}

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  if (len < 126) {
    const header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
    return Buffer.concat([header, payload]);
  }
  if (len < 65536) {
    const header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
    return Buffer.concat([header, payload]);
  }
  const header = Buffer.alloc(10);
  header[0] = 0x80 | (opcode & 0x0f);
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(len), 2);
  return Buffer.concat([header, payload]);
}

function sendWsText(socket: Duplex, data: unknown) {
  if (socket.destroyed || !socket.writable) throw new Error('اتصال وب‌سوکت افزونه بسته است.');
  const payload = Buffer.from(JSON.stringify(data), 'utf8');
  socket.write(encodeWsFrame(0x1, payload));
}

function handleIncomingMessage(rawText: string) {
  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return;
  }
  lastHeartbeatAt = new Date().toISOString();
  if (msg.type === 'hello' || msg.type === 'status-update') {
    if (typeof msg.version === 'string') extensionVersion = msg.version;
    if (Array.isArray(msg.capabilities)) extensionCapabilities = msg.capabilities.map(String);
    if (msg.status && typeof msg.status === 'object' && !Array.isArray(msg.status)) {
      lastStatus = msg.status as Record<string, unknown>;
    }
    return;
  }
  if (msg.type === 'bridge-response' && typeof msg.id === 'string') {
    const entry = pending.get(msg.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    pending.delete(msg.id);
    if (typeof msg.error === 'string' && msg.error) {
      entry.reject(new Error(msg.error));
    } else {
      entry.resolve(msg.result);
    }
  }
}

function setupWebSocketSession(socket: Duplex, head: Buffer) {
  if (activeSocket && activeSocket !== socket) {
    try {
      activeSocket.write(encodeWsFrame(0x8, Buffer.alloc(0)));
      activeSocket.destroy();
    } catch { /* ignore */ }
  }
  activeSocket = socket;
  connectedAt = new Date().toISOString();
  lastHeartbeatAt = connectedAt;

  let buffer: Buffer = head.length ? Buffer.from(head) : Buffer.alloc(0);
  let fragmentedChunks: Buffer[] = [];
  let fragmentedOpcode = 0;

  const processBuffer = () => {
    while (buffer.length >= 2) {
      const b0 = buffer[0]!;
      const b1 = buffer[1]!;
      const fin = Boolean(b0 & 0x80);
      const opcode = b0 & 0x0f;
      const masked = Boolean(b1 & 0x80);
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buffer.length < 4) return;
        payloadLen = buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buffer.length < 10) return;
        const big = buffer.readBigUInt64BE(2);
        if (big > 4_194_304n) {
          socket.destroy();
          return;
        }
        payloadLen = Number(big);
        offset = 10;
      }

      if (payloadLen > 4_194_304) {
        socket.destroy();
        return;
      }

      const maskSize = masked ? 4 : 0;
      if (buffer.length < offset + maskSize + payloadLen) return;

      let payload = buffer.subarray(offset + maskSize, offset + maskSize + payloadLen);
      if (masked) {
        const mask = buffer.subarray(offset, offset + 4);
        const unmasked = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i++) {
          unmasked[i] = payload[i]! ^ mask[i & 3]!;
        }
        payload = unmasked;
      }
      buffer = buffer.subarray(offset + maskSize + payloadLen);

      if (opcode === 0x8) {
        try {
          socket.write(encodeWsFrame(0x8, Buffer.alloc(0)));
        } catch { /* ignore */ }
        socket.end();
        return;
      }
      if (opcode === 0x9) {
        try {
          socket.write(encodeWsFrame(0xA, payload));
        } catch { /* ignore */ }
        lastHeartbeatAt = new Date().toISOString();
        continue;
      }
      if (opcode === 0xA) {
        lastHeartbeatAt = new Date().toISOString();
        continue;
      }
      if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
        if (opcode !== 0x0) {
          fragmentedOpcode = opcode;
          fragmentedChunks = [payload];
        } else {
          fragmentedChunks.push(payload);
        }
        if (fin) {
          const complete = Buffer.concat(fragmentedChunks);
          fragmentedChunks = [];
          if (fragmentedOpcode === 0x1) {
            handleIncomingMessage(complete.toString('utf8'));
          }
        }
      }
    }
  };

  if (buffer.length) processBuffer();
  socket.on('data', (chunk: Buffer) => {
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
    if (buffer.length > 5_000_000) {
      socket.destroy();
      return;
    }
    processBuffer();
  });
  socket.on('end', () => clearActiveSocket(socket));
  socket.on('close', () => clearActiveSocket(socket));
  socket.on('error', () => clearActiveSocket(socket));
}

export function attachExtensionWebSocket(server: Server) {
  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    try {
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      if (url.pathname !== '/api/extension/ws') {
        socket.destroy();
        return;
      }
      const token = url.searchParams.get('token') || '';
      const authHeader = request.headers.authorization || (token ? `Bearer ${token}` : '');
      if (!validExtensionToken(authHeader)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      const key = request.headers['sec-websocket-key'];
      if (!key || typeof key !== 'string') {
        socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      const accept = createHash('sha1')
        .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64');
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
      );
      setupWebSocketSession(socket, head);
    } catch {
      socket.destroy();
    }
  });
}

export function getBridgeSnapshot(): BridgeSnapshot {
  const alive = Boolean(activeSocket && !activeSocket.destroyed && activeSocket.writable);
  return {
    connected: alive,
    transport: alive ? 'websocket' : 'none',
    version: alive ? extensionVersion : '',
    capabilities: alive ? extensionCapabilities : [],
    connectedAt: alive ? connectedAt : null,
    lastHeartbeatAt: alive ? lastHeartbeatAt : null,
    status: alive ? lastStatus : null,
  };
}

export function isBridgeActionAllowed(action: string): boolean {
  return ALLOWED_BRIDGE_ACTIONS.has(action);
}

export async function sendBridgeCommand(
  action: string,
  payload: Record<string, unknown> = {},
  timeoutMs = 30_000,
): Promise<unknown> {
  if (!ALLOWED_BRIDGE_ACTIONS.has(action)) {
    throw new Error(`فرمان «${action}» مجاز نیست.`);
  }
  const socket = activeSocket;
  if (!socket || socket.destroyed || !socket.writable) {
    throw new Error('مرورگر Chrome با افزونهٔ فعال به اپ ویندوز متصل نیست؛ Chrome را باز کن و اتصال افزونه را بررسی کن.');
  }
  const id = `cmd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  const effectiveTimeout =
    action === 'status' ? 4000 :
    action === 'update-apply' ? 360_000 :
    action === 'reveal-contact' ? 120_000 :
    action === 'capture-business' ? 60_000 :
    action === 'login-status' ? 45_000 :
    timeoutMs;

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('افزونهٔ Chrome در زمان مقرر پاسخ نداد؛ مطمئن شو Chrome باز و افزونه فعال است.'));
    }, effectiveTimeout);
    pending.set(id, { resolve, reject, timer });
    try {
      sendWsText(socket, { type: 'bridge-command', id, action, payload });
    } catch (error) {
      clearTimeout(timer);
      pending.delete(id);
      reject(error instanceof Error ? error : new Error('ارسال فرمان به Chrome ممکن نشد.'));
    }
  });
}
