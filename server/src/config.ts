import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { totalmem } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const e = process.env;
const prod = e.NODE_ENV === 'production';
const isVercel = Boolean(e.VERCEL || e.VERCEL_ENV || e.VERCEL_URL);
const isRender = Boolean(e.RENDER || e.RENDER_EXTERNAL_URL || e.RENDER_SERVICE_ID);
const isCloud = isVercel || isRender;
const dbPath = e.DB_PATH || (isVercel ? '/tmp/aurelia.db' : 'data/aurelia.db');

function loadKey(): Buffer {
  if (e.DATA_ENCRYPTION_KEY) {
    const k = Buffer.from(e.DATA_ENCRYPTION_KEY, 'base64');
    if (k.length !== 32) throw new Error('DATA_ENCRYPTION_KEY must be 32 bytes, base64 encoded');
    return k;
  }
  if (dbPath === ':memory:') return randomBytes(32);
  if (prod) {
    console.warn('[AURELIA] DATA_ENCRYPTION_KEY not set in production — using local key file next to DB_PATH. Set DATA_ENCRYPTION_KEY for persistent multi-instance deployments.');
  }
  // Development / single-node convenience: a per-checkout key file (mode 0600, gitignored).
  try {
    const f = resolve(dirname(dbPath), '.devkey');
    if (!existsSync(f)) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, randomBytes(32).toString('base64'), { mode: 0o600 }); }
    return Buffer.from(readFileSync(f, 'utf8').trim(), 'base64');
  } catch {
    return randomBytes(32);
  }
}

const dataKey = loadKey();

function loadSessionKey(): Buffer {
  if (e.SESSION_SECRET) return createHash('sha256').update(e.SESSION_SECRET).digest();
  if (e.DATA_ENCRYPTION_KEY) return createHash('sha256').update(dataKey).update('aurelia-session-v2').digest();
  if (isVercel) {
    const seed = [e.VERCEL_PROJECT_ID, e.VERCEL_GIT_COMMIT_SHA, e.VERCEL_URL, e.VERCEL_ENV].filter(Boolean).join('|') || 'aurelia-vercel-session';
    return createHash('sha256').update(seed).update('aurelia-session-v2').digest();
  }
  return createHash('sha256').update(dataKey).update('aurelia-session-v2').digest();
}

const lowMem = totalmem() < 1.5 * 1024 ** 3 || isCloud;
const resolvedWebRoot = e.WEB_ROOT
  ? resolve(e.WEB_ROOT)
  : [
      resolve('dist/web'),
      fileURLToPath(new URL('../web', import.meta.url)),
      fileURLToPath(new URL('../../dist/web', import.meta.url)),
    ].find((d) => existsSync(d)) || resolve('dist/web');

export const config = {
  prod,
  isVercel,
  isRender,
  isCloud,
  host: e.HOST || '0.0.0.0',
  port: Number(e.PORT || 3000),
  dbPath,
  dataKey,
  sessionKey: loadSessionKey(),
  seedDemo: e.SEED_DEMO ? e.SEED_DEMO === 'true' : true,
  sessionIdleMs: Number(e.SESSION_IDLE_MINUTES || 20) * 60_000,
  sessionAbsMs: Number(e.SESSION_ABSOLUTE_HOURS || 8) * 3_600_000,
  cookieSecure: e.COOKIE_SECURE === 'true' || isCloud,
  trustProxy: e.TRUST_PROXY === 'true' || isCloud,
  scryptN: Number(e.SCRYPT_N || (lowMem ? 32768 : 65536)),
  aiProvider: e.AI_PROVIDER || 'demo',
  aiUrl: e.AI_API_URL || '',
  aiKey: e.AI_API_KEY || '',
  lockoutThreshold: 5,
  lockoutMs: 15 * 60_000,
  webRoot: resolvedWebRoot,
};
