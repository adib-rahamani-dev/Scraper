import { timingSafeEqual } from 'node:crypto';
import type express from 'express';
import type { Lead } from '../shared/types.js';
import { safeCsvCell } from '../shared/security.js';

export function equalHex(left: string, right: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(left) || !/^[0-9a-f]{64}$/i.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
}

export function constantTimeTokenMatch(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function csvCell(value: unknown): string {
  return safeCsvCell(value);
}

export function sendCsv(response: express.Response, leads: Lead[], name: string): void {
  const header = ['عنوان', 'شماره تماس', 'شهر', 'دسته‌بندی', 'منبع', 'امتیاز', 'وضعیت', 'لینک', 'تاریخ'];
  const rows = leads.map((lead) => [lead.title, lead.phone, lead.city, lead.category, lead.source, lead.score, lead.status, lead.url, lead.discoveredAt]);
  const csv = `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
  response.setHeader('content-type', 'text/csv; charset=utf-8');
  response.setHeader('content-disposition', `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`);
  response.send(csv);
}
