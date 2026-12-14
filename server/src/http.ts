import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ZodError, type ZodTypeAny, type z } from 'zod';
import { config } from './config.ts';
import { all, get, run, now } from './db.ts';
import { sha256, verifySessionToken } from './crypto.ts';
import { audit } from './audit.ts';
import { can, type Perm, type Role } from './rbac.ts';
import { log } from './log.ts';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string) { super(message || code); }
}
export interface User { id: number; username: string; name: string; role: Role; patient_id: number | null; department: string | null }
export interface Ctx {
  req: IncomingMessage; res: ServerResponse; url: URL; params: Record<string, string>; query: Record<string, string>;
  body: any; user: User | null; sessionId: string | null; ip: string; reqId: string;
  parse<S extends ZodTypeAny>(schema: S): z.infer<S>;
  actor(): { id?: number; username?: string; role?: string; ip: string };
  setCookie?: string[];
}
type Handler = (c: Ctx) => unknown | Promise<unknown>;
interface Route { method: string; re: RegExp; keys: string[]; perm?: Perm | Perm[]; open?: boolean; csrfExempt?: boolean; maxBody?: number; h: Handler }
const routes: Route[] = [];
let readyHook: (() => Promise<void>) | null = null;
export const setReadyHook = (fn: () => Promise<void>) => { readyHook = fn; };

export const route = (method: string, path: string, opts: { perm?: Perm | Perm[]; open?: boolean; csrfExempt?: boolean; maxBody?: number }, h: Handler) => {
  const keys: string[] = [];
  const re = new RegExp('^' + path.replace(/:([a-z_]+)/gi, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, h, ...opts });
};
export const GET = (p: string, perm: Perm | Perm[] | undefined, h: Handler) => route('GET', p, { perm }, h);
export const POST = (p: string, perm: Perm | Perm[] | undefined, h: Handler) => route('POST', p, { perm }, h);
export const PATCH = (p: string, perm: Perm | Perm[] | undefined, h: Handler) => route('PATCH', p, { perm }, h);
export const PUT = (p: string, perm: Perm | Perm[] | undefined, h: Handler) => route('PUT', p, { perm }, h);
export const DELETE = (p: string, perm: Perm | Perm[] | undefined, h: Handler) => route('DELETE', p, { perm }, h);

// ---- rate limiting (sliding window, in-memory; use a shared store such as Redis when scaling out) ----
const hits = new Map<string, number[]>();
export function rateLimited(key: string, max: number, windowMs: number): boolean {
  const t = Date.now(), arr = (hits.get(key) ?? []).filter((x) => t - x < windowMs);
  arr.push(t); hits.set(key, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || t - v[v.length - 1] > windowMs) hits.delete(k);
  return arr.length > max;
}

// ---- sessions & facility context ----
export const FACILITY_REGISTRY: Record<string, { name: string; mflCode: string; level: string }> = {
  'AURELIA-MAIN': { name: 'Aurelia Flagship Referral Hospital', mflCode: 'MFL-13084', level: 'Level 5 · Referral Hospital' },
  'AURELIA-WEST': { name: 'Aurelia Westlands Outpatient & Day Surgery', mflCode: 'MFL-18421', level: 'Level 4 · Sub-County / Day Surgery' },
  'AURELIA-MCH': { name: 'Aurelia Maternal & Child Wing', mflCode: 'MFL-15209', level: 'Level 4 · Specialist Wing' },
};

const sessionFacility = new Map<string, { facility: string; facilityName: string; branch: string; mflCode: string; facilityLevel: string }>();

export function buildFacilityMeta(facility?: string, branch?: string) {
  const facCode = (facility && facility.trim().toUpperCase()) || 'AURELIA-MAIN';
  const reg = FACILITY_REGISTRY[facCode];
  return {
    facility: facCode,
    facilityName: reg?.name || `${facCode} Health Campus`,
    branch: (branch && branch.trim()) || 'Main Campus',
    mflCode: reg?.mflCode || 'MFL-CUSTOM',
    facilityLevel: reg?.level || 'Registered Health Facility',
  };
}

export function setSessionFacility(sessionId: string, meta: { facility: string; facilityName: string; branch: string; mflCode: string; facilityLevel: string }) {
  sessionFacility.set(sessionId, meta);
  if (sessionFacility.size > 5000) sessionFacility.clear();
}

export function deleteSessionFacility(sessionId: string) {
  sessionFacility.delete(sessionId);
}

export function getSessionFacility(sessionId?: string) {
  const m = sessionId ? sessionFacility.get(sessionId) : undefined;
  return m ?? buildFacilityMeta('AURELIA-MAIN', 'Main Campus');
}

export function loadSession(token: string | undefined, meta?: { ip?: string; ua?: string }): { user: User; sessionId: string; csrf: string } | null {
  if (!token) return null;
  const id = sha256(token);
  const s = get('SELECT s.*, u.username, u.name, u.role, u.patient_id, u.department, u.active FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=?', id);
  const t = Date.now();
  if (s) {
    if (s.revoked || !s.active) return null;
    if (new Date(s.expires_at).getTime() < t || t - new Date(s.last_seen).getTime() > config.sessionIdleMs) {
      run('UPDATE sessions SET revoked=1 WHERE id=?', id);
      return null;
    }
    run('UPDATE sessions SET last_seen=? WHERE id=?', now(), id);
    if (!sessionFacility.has(id)) {
      const p = verifySessionToken(token);
      if (p) setSessionFacility(id, buildFacilityMeta(p.fac, p.br));
    }
    return { sessionId: id, csrf: s.csrf, user: { id: s.user_id, username: s.username, name: s.name, role: s.role, patient_id: s.patient_id, department: s.department } };
  }
  // Ephemeral serverless / cold-start recovery: if this instance's SQLite has not seen the session yet,
  // verify the HMAC-SHA256 v2 token and re-hydrate the session if the user is active.
  const p = verifySessionToken(token);
  if (!p) return null;
  const u = get('SELECT * FROM users WHERE id=? AND active=1', p.uid) ?? get('SELECT * FROM users WHERE username=? AND active=1', p.un);
  if (!u) return null;
  const expIso = new Date(p.exp).toISOString();
  try {
    run(
      'INSERT OR IGNORE INTO sessions (id,user_id,csrf,created_at,last_seen,expires_at,ip,ua) VALUES (?,?,?,?,?,?,?,?)',
      id, u.id, p.csrf, new Date(p.iat || t).toISOString(), now(), expIso, meta?.ip || 'serverless', (meta?.ua || '').slice(0, 160),
    );
  } catch {}
  setSessionFacility(id, buildFacilityMeta(p.fac, p.br));
  return { sessionId: id, csrf: p.csrf, user: { id: u.id, username: u.username, name: u.name, role: u.role, patient_id: u.patient_id, department: u.department } };
}
export const isHttpsReq = (req?: IncomingMessage) =>
  config.cookieSecure ||
  String(req?.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ||
  String(req?.headers.origin || '').startsWith('https://') ||
  String(req?.headers.referer || '').startsWith('https://');
export const cookieHeader = (token: string, maxAgeS: number, isHttps = config.cookieSecure) =>
  `au_session=${token}; HttpOnly; SameSite=${isHttps ? 'None; Secure; Partitioned' : 'Lax'}; Path=/; Max-Age=${maxAgeS}`;
const parseCookies = (h?: string) => Object.fromEntries((h ?? '').split(';').map((x) => x.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, v.join('=')]));

const securityHeaders: Record<string, string> = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin',
  ...(config.cookieSecure ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
};
const staticHeaders: Record<string, string> = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self'; base-uri 'none'; form-action 'self'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  ...(config.cookieSecure ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
};
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

function send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string | string[]> = {}) {
  if (res.headersSent || res.writableEnded) return;
  try {
    const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body ?? null);
    res.writeHead(status, { ...securityHeaders, 'Content-Type': 'application/json; charset=utf-8', ...extra });
    res.end(payload);
  } catch (e: any) {
    log('error', 'send_failed', { err: e?.name, msg: String(e?.message).slice(0, 120) });
    if (!res.writableEnded) try { res.end(); } catch {}
  }
}

async function readBody(req: IncomingMessage, limit = 1_000_000): Promise<any> {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method || '')) return undefined;
  const alreadyEnded = req.readableEnded;
  const chunks: Buffer[] = []; let n = 0;
  if (!alreadyEnded) {
    for await (const c of req) { n += c.length; if (n > limit) throw new HttpError(413, 'payload_too_large'); chunks.push(c as Buffer); }
  }
  if (!n) {
    const pre = alreadyEnded ? (req as any).body : undefined;
    if (pre !== undefined && pre !== null && pre !== '') {
      if (!String(req.headers['content-type'] || '').includes('application/json')) throw new HttpError(415, 'json_required');
      if (typeof pre === 'string') { try { return JSON.parse(pre); } catch { throw new HttpError(400, 'invalid_json'); } }
      if (Buffer.isBuffer(pre)) { try { return JSON.parse(pre.toString('utf8')); } catch { throw new HttpError(400, 'invalid_json'); } }
      return pre;
    }
    return {};
  }
  if (!String(req.headers['content-type'] || '').includes('application/json')) throw new HttpError(415, 'json_required');
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'invalid_json'); }
}

async function serveStatic(url: URL, res: ServerResponse) {
  let decoded = '/';
  try { decoded = decodeURIComponent(url.pathname); } catch { return send(res, 400, { error: 'bad_path' }); }
  const p = normalize(decoded).replace(/^(\.\.[/\\])+/, '');
  let file = join(config.webRoot, p === '/' ? 'index.html' : p);
  if (!resolve(file).startsWith(config.webRoot)) return send(res, 403, { error: 'forbidden' });
  try { if (!(await stat(file)).isFile()) throw 0; } catch { file = join(config.webRoot, 'index.html'); }
  try {
    const data = await readFile(file);
    const hashed = /\/assets\//.test(file);
    if (res.headersSent || res.writableEnded) return;
    res.writeHead(200, { ...staticHeaders, 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache' });
    res.end(data);
  } catch { send(res, 404, { error: 'frontend_not_built', hint: 'run: npm run build' }); }
}

export async function handle(req: IncomingMessage, res: ServerResponse) {
  const t0 = Date.now(), reqId = randomUUID().slice(0, 8);
  let url: URL;
  try { url = new URL(req.url || '/', 'http://localhost'); } catch { return send(res, 400, { error: 'bad_url', requestId: reqId }); }
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = (config.trustProxy && fwd) || req.socket?.remoteAddress || 'unknown';
  let user: User | null = null, status = 200;
  try {
    if (!url.pathname.startsWith('/api/')) return await serveStatic(url, res);
    if (rateLimited(`api:${ip}`, 600, 60_000)) throw new HttpError(429, 'rate_limited');
    if (url.pathname !== '/api/ping' && readyHook) await readyHook();
    const match = routes.map((r) => ({ r, m: r.method === req.method ? r.re.exec(url.pathname) : null })).find((x) => x.m);
    if (!match) throw new HttpError(404, 'not_found');
    const { r, m } = match;
    const bearer = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    const reqMeta = { ip, ua: String(req.headers['user-agent'] || '') };
    const ses = loadSession(parseCookies(req.headers.cookie).au_session, reqMeta) ?? loadSession(bearer, reqMeta);
    user = ses?.user ?? null;
    const params: Record<string, string> = {};
    for (let i = 0; i < r.keys.length; i++) {
      try { params[r.keys[i]] = decodeURIComponent(m![i + 1]); } catch { throw new HttpError(400, 'bad_param'); }
    }
    const ctx: Ctx = {
      req, res, url, ip, reqId, user, sessionId: ses?.sessionId ?? null, query: Object.fromEntries(url.searchParams),
      params, body: undefined,
      parse: (schema) => { try { return schema.parse(ctx.body ?? {}); } catch (e) { if (e instanceof ZodError) throw new HttpError(422, 'validation_failed', e.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ')); throw e; } },
      actor: () => ({ id: user?.id, username: user?.username, role: user?.role, ip }),
    };
    if (!r.open) {
      if (!user || !ses) throw new HttpError(401, 'unauthenticated');
      if (req.method !== 'GET' && !r.csrfExempt) {
        const origin = req.headers.origin;
        const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
        if (origin) {
          let originHost = '';
          try { originHost = new URL(origin).host; } catch {}
          if (!originHost || originHost !== reqHost) { audit(ctx.actor(), 'csrf.origin_mismatch', null, null, 'denied'); throw new HttpError(403, 'bad_origin'); }
        }
        if (req.headers['x-csrf-token'] !== ses.csrf) { audit(ctx.actor(), 'csrf.invalid', null, null, 'denied'); throw new HttpError(403, 'csrf_invalid'); }
      }
      if (r.perm) {
        const need = Array.isArray(r.perm) ? r.perm : [r.perm];
        if (!need.some((p) => can(user!.role, p))) { audit(ctx.actor(), 'authz.denied', 'route', `${req.method} ${url.pathname}`, 'denied'); throw new HttpError(403, 'forbidden', 'Your role does not permit this action'); }
      }
    }
    ctx.body = await readBody(req, r.maxBody);
    const out = await r.h(ctx);
    if (res.writableEnded || res.headersSent) return;
    send(res, status = 200, out ?? { ok: true }, { 'Cache-Control': 'no-store', ...(ctx.setCookie ? { 'Set-Cookie': ctx.setCookie } : {}) });
  } catch (e: any) {
    if (e instanceof HttpError) { status = e.status; send(res, status, { error: e.code, message: e.message === e.code ? undefined : e.message, requestId: reqId }, { 'Cache-Control': 'no-store' }); }
    else { status = 500; log('error', 'unhandled', { reqId, err: e?.name, ...(config.prod ? {} : { errmsg: String(e?.message).slice(0, 200) }) }); send(res, 500, { error: 'internal_error', requestId: reqId }, { 'Cache-Control': 'no-store' }); }
  } finally {
    if (url.pathname.startsWith('/api/')) log('info', 'req', { reqId, method: req.method, path: url.pathname, status, ms: Date.now() - t0, user: user?.username });
  }
}

export const makeServer = () => createServer((req, res) => {
  handle(req, res).catch((e: any) => {
    log('error', 'fatal_req', { err: e?.name, msg: String(e?.message).slice(0, 160) });
    send(res, 500, { error: 'internal_error' });
  });
});
export { all, get, run };
