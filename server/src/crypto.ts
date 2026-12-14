import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.ts';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, o: any) => Promise<Buffer>;

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const token = (n = 32) => randomBytes(n).toString('base64url');

export interface SignedSessionPayload {
  id: string;
  uid: number;
  un: string;
  csrf: string;
  fac: string;
  br: string;
  iat: number;
  exp: number;
}

export function signSessionToken(payload: SignedSessionPayload): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', config.sessionKey).update(body).digest('base64url');
  return `v2.${body}.${sig}`;
}

export function verifySessionToken(tok: string | undefined): SignedSessionPayload | null {
  if (!tok || !tok.startsWith('v2.')) return null;
  const parts = tok.split('.');
  if (parts.length !== 3) return null;
  const [, body, sig] = parts;
  if (!body || !sig) return null;
  try {
    const expected = createHmac('sha256', config.sessionKey).update(body).digest();
    const actual = Buffer.from(sig, 'base64url');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SignedSessionPayload;
    if (!parsed || typeof parsed.uid !== 'number' || typeof parsed.un !== 'string' || typeof parsed.csrf !== 'string' || typeof parsed.exp !== 'number') return null;
    if (parsed.exp <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Field-level AES-256-GCM. Format: v1:iv:tag:ciphertext (base64). */
export function encrypt(plain: string | null | undefined): string | null {
  if (plain == null || plain === '') return null;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', config.dataKey, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}
export function decrypt(blob: string | null | undefined): string | null {
  if (!blob || typeof blob !== 'string') return null;
  const [v, iv, tag, ct] = blob.split(':');
  if (v !== 'v1' || !iv || !tag || !ct) return null;
  try {
    const d = createDecipheriv('aes-256-gcm', config.dataKey, Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
  } catch { return null; }
}
export const mask = (s: string | null, keep = 3) => (s ? '•'.repeat(Math.max(0, s.length - keep)) + s.slice(-keep) : '');

/** Password hashing: scrypt with per-password salt; parameters are embedded so they can be raised later. */
export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16), N = config.scryptN, r = 8, p = 2;
  const h = await scrypt(pw, salt, 32, { N, r, p, maxmem: 512 * 1024 * 1024 });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${h.toString('base64')}`;
}
export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6) return false;
  const [alg, N, r, p, salt, hash] = parts;
  const nVal = Number(N), rVal = Number(r), pVal = Number(p);
  if (alg !== 'scrypt' || !salt || !hash || !Number.isFinite(nVal) || !Number.isFinite(rVal) || !Number.isFinite(pVal) || nVal < 2 || rVal < 1 || pVal < 1) return false;
  try {
    const want = Buffer.from(hash, 'base64');
    if (!want.length) return false;
    const got = await scrypt(pw, Buffer.from(salt, 'base64'), want.length, { N: nVal, r: rVal, p: pVal, maxmem: 512 * 1024 * 1024 });
    return got.length === want.length && timingSafeEqual(got, want);
  } catch {
    return false;
  }
}
export function passwordPolicyError(pw: string): string | null {
  if (pw.length < 12) return 'Password must be at least 12 characters';
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw)) return 'Password needs upper-case, lower-case and a digit';
  if (/password|123456|qwerty|aurelia|nexus/i.test(pw)) return 'Password is too predictable';
  return null;
}

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s) — MFA readiness. */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function b32encode(buf: Buffer): string {
  let bits = 0, val = 0, out = '';
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
export function b32decode(s: string): Buffer {
  let bits = 0, val = 0; const out: number[] = [];
  for (const ch of s.replace(/=+$/, '').toUpperCase()) { const i = B32.indexOf(ch); if (i < 0) continue; val = (val << 5) | i; bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export function totp(secretB32: string, at = Date.now(), digits = 6): string {
  const counter = Math.floor(at / 1000 / 30);
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', b32decode(secretB32)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  const code = (((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 10 ** digits;
  return String(code).padStart(digits, '0');
}
export function verifyTotp(secretB32: string, code: string, at = Date.now()): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  return [-1, 0, 1].some((w) => { const a = Buffer.from(totp(secretB32, at + w * 30_000)), b = Buffer.from(code); return a.length === b.length && timingSafeEqual(a, b); });
}
export const newTotpSecret = () => b32encode(randomBytes(20));
