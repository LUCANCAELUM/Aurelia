import { z } from 'zod';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { GET, POST, PATCH, DELETE, HttpError } from '../http.ts';
import { all, get, run, insert, update, now, db } from '../db.ts';
import { audit, verifyChain } from '../audit.ts';
import { hashPassword, passwordPolicyError } from '../crypto.ts';
import { ROLE_LABELS, ROLE_PERMS, type Role } from '../rbac.ts';
import { config } from '../config.ts';
import { int } from '../lib.ts';
import { getSessionFacility } from './auth.ts';

const roles = Object.keys(ROLE_LABELS) as [Role, ...Role[]];
const hrs = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

GET('/api/admin/roles', ['security:view', 'users:admin'] as any, () => ({ roles: roles.map((r) => ({ role: r, label: ROLE_LABELS[r], permissions: ROLE_PERMS[r] })) }));
GET('/api/admin/users', 'users:admin', () => ({ users: all('SELECT id, username, name, email, role, department, active, mfa_enabled, failed_logins, locked_until, last_login, must_change_password FROM users ORDER BY role, name') }));
POST('/api/admin/users', 'users:admin', async (c) => {
  const b = c.parse(z.object({ username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,32}$/), name: z.string().trim().min(3).max(80), email: z.string().email().max(100), role: z.enum(roles), department: z.string().max(40).optional(), password: z.string().max(200) }));
  if (b.role === 'super_admin' && c.user!.role !== 'super_admin') throw new HttpError(403, 'forbidden');
  const bad = passwordPolicyError(b.password); if (bad) throw new HttpError(422, 'weak_password', bad);
  if (get('SELECT 1 FROM users WHERE username=?', b.username)) throw new HttpError(409, 'username_taken');
  const id = insert('users', { username: b.username, name: b.name, email: b.email, role: b.role, department: b.department ?? null, password_hash: await hashPassword(b.password), must_change_password: 1, created_at: now() });
  audit(c.actor(), 'user.create', 'user', id, 'ok', `role=${b.role}`); return { id };
});
PATCH('/api/admin/users/:id', 'users:admin', (c) => {
  const id = int(c.params.id), u = get('SELECT * FROM users WHERE id=?', id); if (!u) throw new HttpError(404, 'not_found');
  const b = c.parse(z.object({ role: z.enum(roles).optional(), active: z.boolean().optional(), unlock: z.boolean().optional() }));
  if (id === c.user!.id && (b.active === false || (b.role && b.role !== u.role))) throw new HttpError(409, 'self_change', 'You cannot deactivate or re-role your own account');
  if ((b.role === 'super_admin' || u.role === 'super_admin') && c.user!.role !== 'super_admin') throw new HttpError(403, 'forbidden', 'Only a super administrator can change super administrator accounts');
  const row: any = {}; if (b.role) row.role = b.role; if (b.active !== undefined) row.active = b.active ? 1 : 0; if (b.unlock) { row.failed_logins = 0; row.locked_until = null; }
  update('users', id, row); if (b.role || b.active === false) run('UPDATE sessions SET revoked=1 WHERE user_id=?', id);
  audit(c.actor(), 'user.update', 'user', id, 'ok', Object.keys(row).join(',')); return { ok: true };
});

GET('/api/security/overview', 'security:view', (c) => {
  audit(c.actor(), 'security.view', 'security', null);
  const day = hrs(24), users = get<any>('SELECT COUNT(*) n, SUM(mfa_enabled) mfa FROM users WHERE active=1'), priv = get<any>("SELECT COUNT(*) n, SUM(mfa_enabled) mfa FROM users WHERE active=1 AND role IN ('super_admin','hospital_admin','medical_director')");
  const anomalies = all("SELECT username, role, COUNT(DISTINCT entity_id) patients FROM audit_log WHERE action IN ('patient.view','emr.view') AND ts>? GROUP BY user_id HAVING patients>12 ORDER BY patients DESC", hrs(1));
  const chain = verifyChain();
  const posture = [
    { check: 'Audit log hash chain intact', ok: chain.ok, detail: `${chain.checked} entries verified` },
    { check: 'Field-level encryption key configured via environment', ok: !!process.env.DATA_ENCRYPTION_KEY, detail: process.env.DATA_ENCRYPTION_KEY ? 'DATA_ENCRYPTION_KEY set' : 'Using local dev key file — set DATA_ENCRYPTION_KEY for production' },
    { check: 'Secure cookies + HSTS enabled', ok: config.cookieSecure, detail: config.cookieSecure ? 'COOKIE_SECURE=true' : 'Enable behind HTTPS (COOKIE_SECURE=true)' },
    { check: 'Demo seed data disabled', ok: !config.seedDemo, detail: config.seedDemo ? 'SEED_DEMO active — demo accounts with a published password exist; disable in production' : 'No demo accounts' },
    { check: 'scrypt cost ≥ 2^15', ok: config.scryptN >= 32768, detail: `N=${config.scryptN}` },
    { check: 'MFA enrolled for all privileged accounts', ok: priv.n > 0 && priv.mfa === priv.n, detail: `${priv.mfa ?? 0}/${priv.n} privileged accounts` },
    { check: 'Session idle timeout ≤ 30 min', ok: config.sessionIdleMs <= 30 * 60_000, detail: `${config.sessionIdleMs / 60000} min idle / ${config.sessionAbsMs / 3_600_000} h absolute` },
    { check: 'Trusted-proxy mode off unless behind a proxy', ok: !config.trustProxy, detail: config.trustProxy ? 'X-Forwarded-For trusted' : 'Direct client IPs used' },
  ];
  return {
    kpis: { failed_logins_24h: get<any>("SELECT COUNT(*) n FROM audit_log WHERE action='auth.login' AND outcome<>'ok' AND ts>?", day).n, denied_24h: get<any>("SELECT COUNT(*) n FROM audit_log WHERE outcome='denied' AND ts>?", day).n, active_sessions: get<any>('SELECT COUNT(*) n FROM sessions WHERE revoked=0 AND expires_at>?', now()).n, locked_accounts: get<any>('SELECT COUNT(*) n FROM users WHERE locked_until>?', now()).n, mfa_adoption_pct: users.n ? Math.round(((users.mfa ?? 0) / users.n) * 100) : 0, audit_entries: chain.checked, phi_accesses_24h: get<any>("SELECT COUNT(*) n FROM audit_log WHERE action IN ('patient.view','emr.view','fhir.export') AND ts>?", day).n },
    chain, anomalies, posture,
    recent_denied: all("SELECT ts, username, role, action, entity, entity_id, ip FROM audit_log WHERE outcome<>'ok' ORDER BY seq DESC LIMIT 12"),
    timeline: Array.from({ length: 24 }, (_, i) => { const from = hrs(24 - i), to = hrs(23 - i); return { hour: new Date(Date.parse(from)).getUTCHours(), events: get<any>('SELECT COUNT(*) n FROM audit_log WHERE ts>=? AND ts<?', from, to).n, denied: get<any>("SELECT COUNT(*) n FROM audit_log WHERE outcome<>'ok' AND ts>=? AND ts<?", from, to).n }; }),
  };
});
GET('/api/security/audit', 'security:view', (c) => {
  const lim = Math.min(200, Number(c.query.limit) || 60), a = c.query.action || '', u = c.query.user || '', o = c.query.outcome || '';
  return { entries: all("SELECT seq, ts, username, role, action, entity, entity_id, outcome, ip, detail, substr(hash,1,12) hash FROM audit_log WHERE (?='' OR action LIKE ?) AND (?='' OR username=?) AND (?='' OR outcome=?) ORDER BY seq DESC LIMIT ?", a, `${a.replace(/[%_]/g, '')}%`, u, u, o, o, lim) };
});
GET('/api/security/audit/verify', 'security:view', (c) => { const r = verifyChain(); audit(c.actor(), 'security.verify_chain', 'audit_log', null, r.ok ? 'ok' : 'fail'); return r; });
GET('/api/security/sessions', 'security:view', () => ({ sessions: all("SELECT substr(s.id,1,12) ref, s.id, u.username, u.role, s.created_at, s.last_seen, s.ip, s.ua FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.revoked=0 AND s.expires_at>? ORDER BY s.last_seen DESC LIMIT 100", now()) }));
POST('/api/security/sessions/revoke', 'security:admin', (c) => { const b = c.parse(z.object({ ref: z.string().min(8).max(64) })); const r = run('UPDATE sessions SET revoked=1 WHERE id LIKE ?', `${b.ref.replace(/[%_]/g, '')}%`); audit(c.actor(), 'session.revoke', 'session', b.ref.slice(0, 8), 'ok'); return { revoked: Number(r.changes) }; });
GET('/api/security/retention', 'security:view', () => {
  const pol = [['audit_log', 'ts', 7], ['notes', 'created_at', 10], ['invoices', 'issued_at', 7], ['sessions', 'created_at', 0.08]] as const;
  return { policies: pol.map(([t, col, y]) => ({ entity: t, retention_years: y, past_retention: get<any>(`SELECT COUNT(*) n FROM ${t} WHERE ${col} < ?`, new Date(Date.now() - y * 365.25 * 86400000).toISOString()).n })), note: 'Clinical/financial records are never auto-deleted; this report lists candidates for governance review. Only expired sessions can be purged here. Audit entries are append-only by design.' };
});
POST('/api/security/retention/purge-sessions', 'security:admin', (c) => { const r = run('DELETE FROM sessions WHERE (revoked=1 OR expires_at<?) AND created_at<?', now(), new Date(Date.now() - 30 * 86400000).toISOString()); audit(c.actor(), 'retention.purge_sessions', 'session', null, 'ok', `n=${r.changes}`); return { purged: Number(r.changes) }; });
POST('/api/security/backup', 'security:admin', async (c) => {
  if (config.dbPath === ':memory:') throw new HttpError(409, 'no_file_db');
  const { backup } = await import('node:sqlite');
  const backupDir = join(dirname(config.dbPath), 'backups');
  mkdirSync(backupDir, { recursive: true });
  const dest = join(backupDir, `aurelia-${new Date().toISOString().replace(/[:.]/g, '-')}.db`); await backup(db, dest);
  audit(c.actor(), 'backup.create', 'database', null, 'ok'); return { file: dest, note: 'Copy off-host, encrypt, and test restores regularly. Contains PHI and the encrypted-field ciphertext — the DATA_ENCRYPTION_KEY must be backed up separately.' };
});
GET('/api/security/consents', 'security:view', () => ({ summary: all("SELECT type, SUM(granted) granted, COUNT(*) total FROM consents GROUP BY type"), recent: all("SELECT c.type, c.granted, c.updated_at, c.updated_by, p.mrn FROM consents c JOIN patients p ON p.id=c.patient_id ORDER BY c.updated_at DESC LIMIT 15") }));

GET('/api/security/compliance', 'security:view', (c) => {
  audit(c.actor(), 'compliance.view', 'security', null);
  const chain = verifyChain();
  const totalPatients = get<any>('SELECT COUNT(*) n FROM patients')?.n ?? 0;
  const encPatients = get<any>('SELECT COUNT(*) n FROM patients WHERE national_id_enc IS NOT NULL')?.n ?? 0;
  const signedNotes = get<any>('SELECT COUNT(*) n FROM notes WHERE signed=1')?.n ?? 0;
  const totalNotes = get<any>('SELECT COUNT(*) n FROM notes')?.n ?? 0;
  const codedConds = get<any>("SELECT COUNT(*) n FROM conditions WHERE icd10 IS NOT NULL AND trim(icd10)<>''")?.n ?? 0;
  const totalConds = get<any>('SELECT COUNT(*) n FROM conditions')?.n ?? 0;
  const treatConsents = get<any>("SELECT SUM(granted) g, COUNT(*) c FROM consents WHERE type='treatment'") ?? { g: 0, c: 0 };
  const priv = get<any>("SELECT COUNT(*) n, SUM(mfa_enabled) mfa FROM users WHERE active=1 AND role IN ('super_admin','hospital_admin','medical_director')") ?? { n: 0, mfa: 0 };
  const ctrlWitness = get<any>("SELECT COUNT(*) n FROM audit_log WHERE action='controlled.dispense'")?.n ?? 0;
  const breakGlass = all("SELECT ts, username, role, entity_id, detail FROM audit_log WHERE action='phi.break_glass' ORDER BY seq DESC LIMIT 15");

  const checks = [
    { domain: 'Data Protection Act', control: 'Field-level PII encryption (AES-256-GCM)', ok: !!process.env.DATA_ENCRYPTION_KEY && encPatients > 0, detail: `${encPatients}/${totalPatients} patient national IDs encrypted; ${process.env.DATA_ENCRYPTION_KEY ? 'DATA_ENCRYPTION_KEY active' : 'set DATA_ENCRYPTION_KEY for production'}` },
    { domain: 'Data Protection Act', control: 'Explicit patient consent registry & self-service', ok: (treatConsents.c ?? 0) > 0, detail: `${treatConsents.g ?? 0}/${treatConsents.c ?? 0} treatment consents recorded` },
    { domain: 'Digital Health Act / Audit', control: 'Tamper-evident hash-chained audit trail (no PHI in logs)', ok: chain.ok, detail: `${chain.checked} immutable entries verified; READ/DENIED/BREAK-GLASS audited` },
    { domain: 'Digital Health Act / Access', control: 'Role-Based Access Control (RBAC) & idle lock (<= 30m)', ok: config.sessionIdleMs <= 30 * 60_000, detail: `${roles.length} clinical/admin roles · ${config.sessionIdleMs / 60000} min idle timeout` },
    { domain: 'Digital Health Act / Access', control: 'MFA enforced for privileged governance accounts', ok: priv.n > 0 && priv.mfa === priv.n, detail: `${priv.mfa ?? 0}/${priv.n} privileged accounts MFA-enabled` },
    { domain: 'Interoperability (HL7 FHIR)', control: 'HL7 FHIR R4 Bundle & LOINC vitals export', ok: true, detail: 'Active on /api/patients/:id/fhir (Patient, Condition, Observation, MedicationRequest, Encounter)' },
    { domain: 'Ministry / WHO Coding', control: 'ICD-10 morbidity coding on clinical diagnoses', ok: totalConds === 0 || codedConds === totalConds, detail: `${codedConds}/${totalConds} diagnoses mapped to ICD-10 codes` },
    { domain: 'Clinical Governance', control: 'SHA-256 locked clinician e-signatures & witness dispense', ok: signedNotes > 0 || totalNotes === 0, detail: `${signedNotes}/${totalNotes} notes e-signed · ${ctrlWitness} controlled-drug witness logs` },
    { domain: 'Statutory Retention', control: 'Non-destructive medical record retention (10y EMR / 7y Billing)', ok: true, detail: 'Clinical & financial records protected from auto-deletion; online SQLite backup supported' },
    { domain: 'Transport & Production', control: 'HTTPS secure cookies + production seed lock', ok: config.cookieSecure && !config.seedDemo, detail: `${config.cookieSecure ? 'COOKIE_SECURE=true' : 'Enable COOKIE_SECURE=true behind TLS'} · ${config.seedDemo ? 'Disable SEED_DEMO for live go-live' : 'Demo accounts disabled'}` },
  ];

  const passed = checks.filter((x) => x.ok).length;
  const fac = getSessionFacility(c.sessionId ?? undefined);
  const statutoryReturn = {
    period: now().slice(0, 7),
    generated_at: now(),
    facility_code: fac.facility,
    mfl_code: fac.mflCode,
    facility_name: fac.facilityName,
    facility_level: fac.facilityLevel,
    metrics: {
      registered_patients: totalPatients,
      outpatient_appointments: get<any>('SELECT COUNT(*) n FROM appointments')?.n ?? 0,
      emergency_visits: get<any>('SELECT COUNT(*) n FROM ed_visits')?.n ?? 0,
      inpatient_admissions: get<any>('SELECT COUNT(*) n FROM admissions')?.n ?? 0,
      inpatient_discharges: get<any>("SELECT COUNT(*) n FROM admissions WHERE status='discharged'")?.n ?? 0,
      lab_tests_verified: get<any>("SELECT COUNT(*) n FROM lab_orders WHERE status='verified'")?.n ?? 0,
      imaging_studies_reported: get<any>("SELECT COUNT(*) n FROM imaging_orders WHERE status IN ('reported','verified')")?.n ?? 0,
      prescriptions_dispensed: get<any>("SELECT COUNT(*) n FROM prescriptions WHERE status='dispensed'")?.n ?? 0,
      insurance_claims_submitted: get<any>("SELECT COUNT(*) n FROM claims WHERE status IN ('submitted','approved','paid')")?.n ?? 0,
      break_glass_events: breakGlass.length,
    },
    morbidity_icd10: all("SELECT COALESCE(NULLIF(trim(icd10),''), 'UNSPECIFIED') icd10, name, COUNT(*) cases FROM conditions GROUP BY icd10, name ORDER BY cases DESC, name LIMIT 15"),
    break_glass_log: breakGlass,
  };

  return {
    scorePct: Math.round((passed / checks.length) * 100),
    passed,
    total: checks.length,
    checks,
    statutoryReturn,
  };
});
void DELETE;
