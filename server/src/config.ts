import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const e = process.env;
const prod = e.NODE_ENV === 'production';
const dbPath = e.DB_PATH || 'data/aurelia.db';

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

export const config = {
  prod,
  host: e.HOST || '0.0.0.0',
  port: Number(e.PORT || 3000),
  dbPath,
  dataKey: loadKey(),
  seedDemo: e.SEED_DEMO ? e.SEED_DEMO === 'true' : true,
  sessionIdleMs: Number(e.SESSION_IDLE_MINUTES || 20) * 60_000,
  sessionAbsMs: Number(e.SESSION_ABSOLUTE_HOURS || 8) * 3_600_000,
  cookieSecure: e.COOKIE_SECURE === 'true',
  trustProxy: e.TRUST_PROXY === 'true',
  scryptN: Number(e.SCRYPT_N || 65536),
  aiProvider: e.AI_PROVIDER || 'demo',
  aiUrl: e.AI_API_URL || '',
  aiKey: e.AI_API_KEY || '',
  lockoutThreshold: 5,
  lockoutMs: 15 * 60_000,
  webRoot: resolve(e.WEB_ROOT || 'dist/web'),
};
