import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {isIP} from 'node:net';
import type {ServerConfig} from '../../core/config.ts';
import type {Session} from '../session.ts';

export interface TicketPrincipal {
  version: 1;
  account: string;
  zoneId: number;
  issuedAt: number;
  expiresAt: number;
  nonce: string;
}
function requireSecret(secret: string): void {
  if (Buffer.byteLength(secret, 'utf8') < 32) throw Error('AUTH_SECRET至少需要32字节');
}
export function issueLoginTicket(secret: string, account: string, zoneId: number, ttl = 900, now = Math.floor(Date.now() / 1000)): string {
  requireSecret(secret);
  if (!account || account.length > 128 || !Number.isSafeInteger(zoneId) || zoneId < 1 || !Number.isSafeInteger(ttl) || ttl < 1 || ttl > 86400) throw Error('登录票据参数无效');
  const body = Buffer.from(JSON.stringify({version: 1, account, zoneId, issuedAt: now, expiresAt: now + ttl, nonce: randomBytes(16).toString('hex')})).toString('base64url');
  return body + '.' + createHmac('sha256', secret).update(body).digest('base64url');
}
export function verifyLoginTicket(secret: string, token: string, account: string, zoneId: number, now = Math.floor(Date.now() / 1000)): Readonly<TicketPrincipal> | null {
  if (Buffer.byteLength(secret, 'utf8') < 32 || typeof token !== 'string' || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts.every(part => /^[A-Za-z0-9_-]+$/.test(part))) return null;
  const [body, signature] = parts, expected = createHmac('sha256', secret).update(body).digest();
  const received = Buffer.from(signature, 'base64url');
  if (received.length !== expected.length || received.toString('base64url') !== signature || !timingSafeEqual(received, expected)) return null;
  try {
    const raw = Buffer.from(body, 'base64url'); if (raw.toString('base64url') !== body) return null;
    const p = JSON.parse(raw.toString('utf8'));
    if (p.version !== 1 || p.account !== account || p.zoneId !== zoneId || !Number.isSafeInteger(p.issuedAt) || !Number.isSafeInteger(p.expiresAt)
      || p.issuedAt > now + 30 || p.expiresAt <= now || p.expiresAt <= p.issuedAt || p.expiresAt - p.issuedAt > 86400 || !/^[a-f0-9]{32}$/.test(p.nonce)) return null;
    return Object.freeze(p) as TicketPrincipal;
  } catch {return null;}
}
export function sessionTicketValid(session: Session, config: ServerConfig, now = Math.floor(Date.now() / 1000)): boolean {
  const p = session.authPrincipal;
  return !!p && !!session.account && p.account === session.account.account && p.zoneId === session.account.zone_id
    && p.zoneId === config.zoneId && p.expiresAt > now;
}
export function gmAllowed(session: Session, config: ServerConfig): boolean {
  if (!session.player || session.isClosed) return false;
  const mode = config.gmAccessMode ?? 'local';
  if (mode === 'disabled') return false;
  if (mode === 'admin') return config.authMode === 'ticket' && sessionTicketValid(session, config)
    && (config.gmAccounts ?? []).includes(session.account!.account);
  const remote = session.remote ?? '', separator = remote.lastIndexOf(':');
  const host = remote.slice(0, separator).replace(/^\[|\]$/g, '');
  return host === '::1' || (isIP(host) === 4 && host.startsWith('127.')) ||
    (host.startsWith('::ffff:') && isIP(host.slice(7)) === 4 && host.slice(7).startsWith('127.'));
}
