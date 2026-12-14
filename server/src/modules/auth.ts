import { z } from 'zod';
import { GET, POST, route, HttpError, cookieHeader, isHttpsReq, rateLimited } from '../http.ts';
import { all, get, run, now } from '../db.ts';
import { hashPassword, verifyPassword, passwordPolicyError, sha256, token, encrypt, decrypt, verifyTotp, newTotpSecret } from '../crypto.ts';
import { audit } from '../audit.ts';
import { config } from '../config.ts';
import { ROLE_LABELS, ROLE_PERMS } from '../rbac.ts';

let dummyHash: Promise<string> | null = null; // equalises timing for unknown usernames
const sessionFacility = new Map<string, { facility: string; facilityName: string; branch: string; mflCode: string; facilityLevel: string }>();

export const FACILITY_REGISTRY: Record<string, { name: string; mflCode: string; level: string }> = {
  'AURELIA-MAIN': { name: 'Aurelia Flagship Referral Hospital', mflCode: 'MFL-13084', level: 'Level 5 · Referral Hospital' },
  'AURELIA-WEST': { name: 'Aurelia Westlands Outpatient & Day Surgery', mflCode: 'MFL-18421', level: 'Level 4 · Sub-County / Day Surgery' },
  'AURELIA-MCH': { name: 'Aurelia Maternal & Child Wing', mflCode: 'MFL-15209', level: 'Level 4 · Specialist Wing' },
};

export function getSessionFacility(sessionId?: string) {
  const m = sessionId ? sessionFacility.get(sessionId) : undefined;
  return m ?? {
    facility: 'AURELIA-MAIN',
    facilityName: FACILITY_REGISTRY['AURELIA-MAIN'].name,
    branch: 'Main Campus',
    mflCode: FACILITY_REGISTRY['AURELIA-MAIN'].mflCode,
    facilityLevel: FACILITY_REGISTRY['AURELIA-MAIN'].level,
  };
}

const publicUser = (u: any, meta?: { facility: string; facilityName: string; branch: string; mflCode: string; facilityLevel: string }) => ({
  id: u.id, username: u.username, name: u.name, role: u.role, roleLabel: (ROLE_LABELS as any)[u.role],
  department: u.department, patient_id: u.patient_id, mfa_enabled: !!u.mfa_enabled,
  permissions: ROLE_PERMS[u.role as keyof typeof ROLE_PERMS],
  facility: meta?.facility ?? 'AURELIA-MAIN',
  facilityName: meta?.facilityName ?? FACILITY_REGISTRY['AURELIA-MAIN'].name,
  branch: meta?.branch ?? 'Main Campus',
  mflCode: meta?.mflCode ?? FACILITY_REGISTRY['AURELIA-MAIN'].mflCode,
  facilityLevel: meta?.facilityLevel ?? FACILITY_REGISTRY['AURELIA-MAIN'].level,
});

route('POST', '/api/auth/login', { open: true }, async (c) => {
  if (rateLimited(`login:${c.ip}`, 10, 60_000)) { audit({ ip: c.ip }, 'auth.rate_limited', 'ip', null, 'denied'); throw new HttpError(429, 'rate_limited', 'Too many attempts. Try again shortly.'); }
  const { username, password, otp, facility, branch } = c.parse(z.object({
    username: z.string().min(1).max(64),
    password: z.string().min(1).max(256),
    otp: z.string().max(10).optional(),
    facility: z.string().trim().max(40).optional(),
    branch: z.string().trim().max(80).optional(),
  }));
  const u = get('SELECT * FROM users WHERE username=?', username.toLowerCase());
  const generic = new HttpError(401, 'invalid_credentials', 'Invalid credentials or account locked');
  if (!u) {
    try {
      const dh = await (dummyHash ??= hashPassword('dummy-password-for-timing'));
      await verifyPassword(password, dh);
    } catch { dummyHash = null; }
    audit({ ip: c.ip }, 'auth.login', 'user', null, 'fail', 'unknown_user'); throw generic;
  }
  const actor = { id: u.id, username: u.username, role: u.role, ip: c.ip };
  if (!u.active || (u.locked_until && new Date(u.locked_until).getTime() > Date.now())) { audit(actor, 'auth.login', 'user', u.id, 'denied', 'locked_or_inactive'); throw generic; }
  const fail = (why: string) => {
    const n = u.failed_logins + 1, lock = n >= config.lockoutThreshold;
    run('UPDATE users SET failed_logins=?, locked_until=? WHERE id=?', lock ? 0 : n, lock ? new Date(Date.now() + config.lockoutMs).toISOString() : null, u.id);
    audit(actor, 'auth.login', 'user', u.id, 'fail', why + (lock ? ';locked' : '')); throw generic;
  };
  if (!(await verifyPassword(password, u.password_hash))) fail('bad_password');
  if (u.mfa_enabled) {
    if (!otp) throw new HttpError(401, 'mfa_required', 'Enter your authenticator code');
    if (!verifyTotp(decrypt(u.mfa_secret_enc) || '', otp)) fail('bad_otp');
  }
  const tok = token(), csrf = token(16), sid = sha256(tok);
  const facCode = (facility && facility.toUpperCase()) || 'AURELIA-MAIN';
  const reg = FACILITY_REGISTRY[facCode];
  const meta = {
    facility: facCode,
    facilityName: reg?.name || `${facCode} Health Campus`,
    branch: branch || 'Main Campus',
    mflCode: reg?.mflCode || 'MFL-CUSTOM',
    facilityLevel: reg?.level || 'Registered Health Facility',
  };
  sessionFacility.set(sid, meta);
  if (sessionFacility.size > 5000) sessionFacility.clear();
  run('INSERT INTO sessions (id,user_id,csrf,created_at,last_seen,expires_at,ip,ua) VALUES (?,?,?,?,?,?,?,?)', sid, u.id, csrf, now(), now(), new Date(Date.now() + config.sessionAbsMs).toISOString(), c.ip, String(c.req.headers['user-agent'] || '').slice(0, 160));
  run('UPDATE users SET failed_logins=0, locked_until=NULL, last_login=? WHERE id=?', now(), u.id);
  audit(actor, 'auth.login', 'user', u.id, 'ok', `facility=${meta.facility}`);
  c.setCookie = [cookieHeader(tok, config.sessionAbsMs / 1000, isHttpsReq(c.req))];
  return { user: publicUser(u, meta), csrf, sessionToken: tok, mustChangePassword: !!u.must_change_password, aiMode: config.aiProvider };
});

GET('/api/auth/me', undefined, (c) => {
  const u = get('SELECT * FROM users WHERE id=?', c.user!.id);
  const s = get('SELECT csrf, expires_at FROM sessions WHERE id=?', c.sessionId);
  if (!u || !s) throw new HttpError(401, 'unauthenticated');
  const meta = c.sessionId ? sessionFacility.get(c.sessionId) : undefined;
  return { user: publicUser(u, meta), csrf: s.csrf, expiresAt: s.expires_at, idleMinutes: config.sessionIdleMs / 60000, aiMode: config.aiProvider };
});

POST('/api/auth/logout', undefined, (c) => {
  if (c.sessionId) {
    run('UPDATE sessions SET revoked=1 WHERE id=?', c.sessionId);
    sessionFacility.delete(c.sessionId);
  }
  audit(c.actor(), 'auth.logout', 'user', c.user!.id);
  c.setCookie = [cookieHeader('', 0, isHttpsReq(c.req))]; return { ok: true };
});

POST('/api/auth/password', undefined, async (c) => {
  const { current, next } = c.parse(z.object({ current: z.string().max(256), next: z.string().max(256) }));
  const u = get('SELECT * FROM users WHERE id=?', c.user!.id);
  if (!u || !(await verifyPassword(current, u.password_hash))) { audit(c.actor(), 'auth.password_change', 'user', c.user!.id, 'fail'); throw new HttpError(403, 'invalid_credentials', 'Current password is incorrect'); }
  const bad = passwordPolicyError(next); if (bad) throw new HttpError(422, 'weak_password', bad);
  run('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?', await hashPassword(next), u.id);
  run('UPDATE sessions SET revoked=1 WHERE user_id=? AND id<>?', u.id, c.sessionId); // sign out other devices
  audit(c.actor(), 'auth.password_change', 'user', u.id); return { ok: true };
});

POST('/api/auth/mfa/setup', undefined, (c) => {
  const secret = newTotpSecret();
  run('UPDATE users SET mfa_secret_enc=?, mfa_enabled=0 WHERE id=?', encrypt(secret), c.user!.id);
  audit(c.actor(), 'auth.mfa_setup', 'user', c.user!.id);
  return { secret, otpauth: `otpauth://totp/AureliaHealthOS:${encodeURIComponent(c.user!.username)}?secret=${secret}&issuer=AureliaHealthOS` };
});
POST('/api/auth/mfa/enable', undefined, (c) => {
  const { code } = c.parse(z.object({ code: z.string().length(6) }));
  const u = get('SELECT mfa_secret_enc FROM users WHERE id=?', c.user!.id);
  if (!u?.mfa_secret_enc || !verifyTotp(decrypt(u.mfa_secret_enc) || '', code)) throw new HttpError(422, 'invalid_code');
  run('UPDATE users SET mfa_enabled=1 WHERE id=?', c.user!.id); audit(c.actor(), 'auth.mfa_enable', 'user', c.user!.id); return { ok: true };
});
POST('/api/auth/mfa/disable', undefined, async (c) => {
  const { password } = c.parse(z.object({ password: z.string().max(256) }));
  const u = get('SELECT * FROM users WHERE id=?', c.user!.id);
  if (!u || !(await verifyPassword(password, u.password_hash))) throw new HttpError(403, 'invalid_credentials');
  run('UPDATE users SET mfa_enabled=0, mfa_secret_enc=NULL WHERE id=?', c.user!.id); audit(c.actor(), 'auth.mfa_disable', 'user', c.user!.id); return { ok: true };
});

GET('/api/health', undefined, () => ({ status: 'ok', time: now() }));
route('GET', '/api/ping', { open: true }, () => ({ status: 'ok', demo: config.seedDemo }));
void all;
