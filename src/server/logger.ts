import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { redactDiagnosticText } from '../shared/selector-registry.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface StructuredLogEntry {
  at: string;
  level: LogLevel;
  component: string;
  event: string;
  message: string;
  meta?: Record<string, string | number | boolean | null>;
}

const MAX_BYTES = 2 * 1024 * 1024; // 2 MB per file
const MAX_ROTATED_FILES = 5;

function sanitizeMeta(meta?: Record<string, unknown>): StructuredLogEntry['meta'] {
  if (!meta) return undefined;
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(meta)) {
    const safeKey = k.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 48);
    if (!safeKey) continue;
    if (/password|secret|token|apikey|api_key|authorization|cookie|phone/i.test(safeKey)) {
      out[safeKey] = '[REDACTED]';
    } else if (typeof v === 'string') {
      out[safeKey] = redactDiagnosticText(v, 240);
    } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
      out[safeKey] = v;
    } else if (v !== undefined) {
      out[safeKey] = redactDiagnosticText(String(v), 200);
    }
  }
  return Object.keys(out).length ? out : undefined;
}

export class RotatingJsonLogger {
  readonly logFile: string;
  private readonly maxBytes: number;
  private readonly maxFiles: number;

  constructor(logDir: string, options: { filename?: string; maxBytes?: number; maxFiles?: number } = {}) {
    this.logFile = join(logDir, options.filename ?? 'lead-radar.jsonl');
    this.maxBytes = Math.max(1024, options.maxBytes ?? MAX_BYTES);
    this.maxFiles = Math.max(1, Math.min(20, options.maxFiles ?? MAX_ROTATED_FILES));
    mkdirSync(dirname(this.logFile), { recursive: true });
  }

  private rotateIfNeeded(): void {
    try {
      if (!existsSync(this.logFile)) return;
      if (statSync(this.logFile).size < this.maxBytes) return;
      for (let i = this.maxFiles; i >= 1; i--) {
        const src = i === 1 ? this.logFile : `${this.logFile}.${i - 1}`;
        const dst = `${this.logFile}.${i}`;
        if (!existsSync(src)) continue;
        if (i === this.maxFiles && existsSync(dst)) {
          try { unlinkSync(dst); } catch { /* ignore */ }
        }
        try { renameSync(src, dst); } catch { /* ignore */ }
      }
    } catch {
      // Never crash caller due to log rotation.
    }
  }

  log(level: LogLevel, component: string, event: string, message: string, meta?: Record<string, unknown>): StructuredLogEntry {
    const entry: StructuredLogEntry = {
      at: new Date().toISOString(),
      level,
      component: redactDiagnosticText(component, 40),
      event: redactDiagnosticText(event, 60),
      message: redactDiagnosticText(message, 400),
      meta: sanitizeMeta(meta),
    };
    try {
      this.rotateIfNeeded();
      appendFileSync(this.logFile, JSON.stringify(entry) + '\n', 'utf8');
    } catch {
      // Non-fatal.
    }
    return entry;
  }

  info(component: string, event: string, message: string, meta?: Record<string, unknown>) {
    return this.log('info', component, event, message, meta);
  }
  warn(component: string, event: string, message: string, meta?: Record<string, unknown>) {
    return this.log('warn', component, event, message, meta);
  }
  error(component: string, event: string, message: string, meta?: Record<string, unknown>) {
    return this.log('error', component, event, message, meta);
  }

  readRecent(limit = 100): StructuredLogEntry[] {
    const max = Math.max(1, Math.min(500, limit));
    if (!existsSync(this.logFile)) return [];
    try {
      const lines = readFileSync(this.logFile, 'utf8').trim().split('\n').filter(Boolean);
      const parsed: StructuredLogEntry[] = [];
      for (const line of lines.slice(-max).reverse()) {
        try {
          parsed.push(JSON.parse(line) as StructuredLogEntry);
        } catch { /* skip malformed line */ }
      }
      return parsed;
    } catch {
      return [];
    }
  }
}

export function createDefaultLogger(dataDir: string): RotatingJsonLogger {
  return new RotatingJsonLogger(join(dataDir, 'logs'));
}
