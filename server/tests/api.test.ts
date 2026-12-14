import test from 'node:test';
import assert from 'node:assert/strict';
import { server, anon, login, PW, db } from './helpers.ts';
import { totp, verifyTotp, encrypt, decrypt, hashPassword, verifyPassword, b32encode } from '../src/crypto.ts';
import { news2, flagFor, labTest } from '../src/knowledge.ts';
import { verifyChain } from '../src/audit.ts';

test.after(() => server.close());
const demoPatient = () => db.get<any>("SELECT patient_id id FROM users WHERE username='patient'")!.id as number;

test('authentication: success, generic failures, lockout', async () => {
  const bad = await anon().call('POST', '/api/auth/login', { username: 'doctor', password: 'wrong' });
  const unknown = await anon().call('POST', '/api/auth/login', { username: 'nobody', password: 'wrong' });
  assert.equal(bad.status, 401); assert.equal(unknown.status, 401);
  assert.equal(bad.body.message, unknown.body.message, 'must not reveal whether the user exists');
  const c = anon();
  for (let i = 0; i < 5; i++) await c.call('POST', '/api/auth/login', { username: 'cashier', password: 'bad' });
  const locked = await anon().call('POST', '/api/auth/login', { username: 'cashier', password: PW });
  assert.equal(locked.status, 401, 'account locked even with correct password');
  assert.ok(db.get("SELECT locked_until FROM users WHERE username='cashier'")!.locked_until);
  db.run("UPDATE users SET locked_until=NULL, failed_logins=0 WHERE username='cashier'"); // unlock for later tests
  assert.equal((await anon().call('POST', '/api/auth/login', { username: 'cashier', password: PW })).status, 200);
});
test('login rate limiting per IP', async () => {
  const c = anon('10.200.0.1'); let last = 0;
  for (let i = 0; i < 12; i++) last = (await c.call('POST', '/api/auth/login', { username: 'x', password: 'y' })).status;
  assert.equal(last, 429);
});
test('unauthenticated, CSRF and security headers', async () => {
  const ping = await anon().call('GET', '/api/ping');
  assert.equal(ping.status, 200);
  assert.equal(ping.body.status, 'ok');
  assert.equal(ping.body.demo, undefined, 'public ping must not advertise demo mode');
  assert.equal((await anon().call('GET', '/api/patients')).status, 401);
  const d = await login('doctor');
  assert.equal((await d.call('POST', '/api/tasks', { text: 'csrf check task' }, { 'x-csrf-token': 'wrong' })).status, 403);
  assert.equal((await d.call('POST', '/api/tasks', { text: 'csrf check task' })).status, 200);
  assert.equal((await d.call('POST', '/api/tasks', { text: 'x' }, { origin: 'https://evil.example' })).status, 403);
  const r = await d.call('GET', '/api/auth/me'); const h = r.headers;
  assert.match(h.get('content-security-policy')!, /default-src 'self'/); assert.equal(h.get('x-content-type-options'), 'nosniff'); assert.equal(h.get('x-frame-options'), 'DENY'); assert.equal(h.get('cache-control'), 'no-store');
});
test('session idle expiry and logout revoke access', async () => {
  const d = await login('nurse'); assert.equal((await d.call('GET', '/api/auth/me')).status, 200);
  db.run("UPDATE sessions SET last_seen=? WHERE user_id=(SELECT id FROM users WHERE username='nurse')", new Date(Date.now() - 3600_000).toISOString());
  assert.equal((await d.call('GET', '/api/auth/me')).status, 401);
  const e = await login('nurse'); await e.call('POST', '/api/auth/logout'); assert.equal((await e.call('GET', '/api/auth/me')).status, 401);
});
test('RBAC: server-side enforcement per role', async () => {
  const nurse = await login('nurse'), cashier = await login('cashier'), patient = await login('patient'), lab = await login('labsci'), hr = await login('hr');
  assert.equal((await nurse.call('POST', '/api/pharmacy/prescriptions', { patient_id: 1, drug_id: 1, dose: '1', frequency: 'once daily', duration_days: 1 })).status, 403);
  assert.equal((await nurse.call('POST', '/api/notes/1/sign')).status, 403, 'nurses cannot e-sign');
  assert.equal((await cashier.call('GET', '/api/patients/1/emr')).status, 403);
  assert.equal((await cashier.call('GET', '/api/security/overview')).status, 403);
  assert.equal((await lab.call('GET', '/api/finance/overview')).status, 403);
  assert.equal((await hr.call('GET', '/api/patients')).status, 403);
  assert.equal((await patient.call('GET', '/api/patients')).status, 403);
  assert.equal((await patient.call('GET', '/api/patients/1')).status, 403);
  assert.equal((await patient.call('POST', '/api/ai/chat', { query: 'ward capacity' })).status, 403);
  const me = await patient.call('GET', '/api/portal/me'); assert.equal(me.status, 200); assert.equal(me.body.patient.id, demoPatient());
  assert.equal((await nurse.call('GET', '/api/portal/me')).status, 403);
  assert.ok(db.get("SELECT 1 FROM audit_log WHERE action='authz.denied'"), 'denials are audited');
});
test('every read endpoint responds for the super administrator (smoke)', async () => {
  const s = await login('superadmin'), pid = demoPatient();
  const paths = ['/api/dashboard', '/api/dashboard?range=7&dept=Surgery', '/api/radar', '/api/twin', '/api/analytics', `/api/patients`, `/api/patients?q=sample`, `/api/patients/${pid}`, `/api/patients/${pid}/timeline`, `/api/patients/${pid}/emr`, `/api/patients/${pid}/fhir`, `/api/ai/patient/${pid}`, '/api/ed/board', '/api/beds', '/api/discharge', '/api/handover?ward_id=1', '/api/tasks', '/api/lab/orders', '/api/lab/catalog', '/api/lab/analytics', '/api/radiology/worklist', '/api/radiology/dicom', '/api/pharmacy/inventory', '/api/pharmacy/prescriptions', '/api/pharmacy/controlled-audit', `/api/pharmacy/reconcile/${pid}`, '/api/finance/overview', '/api/finance/invoices', '/api/finance/invoices/1', '/api/finance/claims', '/api/finance/expenses', '/api/hr/staff', '/api/hr/shifts', '/api/hr/attendance', '/api/hr/leave', '/api/hr/credentials', '/api/hr/workload', '/api/appointments', '/api/appointments/doctors', '/api/search?q=sample', '/api/admin/users', '/api/admin/roles', '/api/security/overview', '/api/security/audit', '/api/security/audit/verify', '/api/security/sessions', '/api/security/retention', '/api/security/consents'];
  for (const p of paths) { const r = await s.call('GET', p); assert.equal(r.status, 200, `${p} -> ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`); }
});
test('patient registration: validation, duplicate detection, encrypted national ID', async () => {
  const r = await login('reception');
  assert.equal((await r.call('POST', '/api/patients', { first_name: '', last_name: 'X', dob: '2090-01-01', sex: 'F' })).status, 422);
  const ok = await r.call('POST', '/api/patients', { first_name: 'Test', last_name: 'Synthetic', dob: '1990-05-05', sex: 'F', national_id: 'SYN-123456' });
  assert.equal(ok.status, 200); assert.match(ok.body.mrn, /^AU-\d{4}-\d{6}[A-Z]$/);
  assert.equal((await r.call('POST', '/api/patients', { first_name: 'Test', last_name: 'Synthetic', dob: '1990-05-05', sex: 'F' })).status, 409);
  const raw = db.get<any>('SELECT national_id_enc FROM patients WHERE id=(SELECT id FROM patients WHERE mrn=?)', ok.body.mrn)!.national_id_enc;
  assert.ok(raw.startsWith('v1:') && !raw.includes('SYN-123456')); assert.equal(decrypt(raw), 'SYN-123456');
  const view = await r.call('GET', `/api/patients/${db.get<any>('SELECT id FROM patients WHERE mrn=?', ok.body.mrn)!.id}`);
  assert.ok(view.body.patient.national_id_masked.endsWith('456')); assert.ok(!JSON.stringify(view.body).includes('SYN-123456'));
});
test('prescribing safety: allergy + interaction overrides, audit', async () => {
  const d = await login('doctor'), pid = demoPatient();
  const drugId = (g: string) => db.get<any>('SELECT id FROM drugs WHERE generic=?', g)!.id;
  const blocked = await d.call('POST', '/api/pharmacy/prescriptions', { patient_id: pid, drug_id: drugId('amoxicillin'), dose: '500 mg', frequency: 'three times daily', duration_days: 5 });
  assert.equal(blocked.status, 409); assert.equal(blocked.body.error, 'safety_override_required'); assert.match(blocked.body.message, /allergy/i);
  const inter = await d.call('POST', '/api/pharmacy/check', { patient_id: pid, drug_id: drugId('ibuprofen') });
  assert.ok(inter.body.warnings.some((w: any) => w.type === 'interaction' && /warfarin/.test(w.note)));
  const over = await d.call('POST', '/api/pharmacy/prescriptions', { patient_id: pid, drug_id: drugId('amoxicillin'), dose: '500 mg', frequency: 'three times daily', duration_days: 5, override_reason: 'Allergy history reviewed; supervised challenge' });
  assert.equal(over.status, 200); assert.ok(db.get("SELECT 1 FROM audit_log WHERE action='rx.override'"));
  assert.equal((await d.call('POST', '/api/pharmacy/prescriptions', { patient_id: pid, drug_id: drugId('amoxicillin'), dose: '1', frequency: 'once daily', duration_days: 5, override_reason: 'short' })).status, 422, 'override reason must be meaningful');
});
test('pharmacy workflow: verify → dispense, controlled drugs need independent witness, stock decrements', async () => {
  const d = await login('doctor'), ph = await login('pharmacist'), pid = demoPatient();
  const morphine = db.get<any>("SELECT * FROM drugs WHERE generic='morphine'")!;
  const rx = await d.call('POST', '/api/pharmacy/prescriptions', { patient_id: pid, drug_id: morphine.id, dose: '5 mg', route: 'IV', frequency: 'as required', duration_days: 1 });
  assert.equal(rx.status, 200, JSON.stringify(rx.body));
  assert.equal((await ph.call('POST', `/api/pharmacy/prescriptions/${rx.body.id}/dispense`, {})).status, 409, 'cannot dispense before verification');
  assert.equal((await ph.call('POST', `/api/pharmacy/prescriptions/${rx.body.id}/verify`)).status, 200);
  assert.equal((await ph.call('POST', `/api/pharmacy/prescriptions/${rx.body.id}/dispense`, {})).status, 422);
  assert.equal((await ph.call('POST', `/api/pharmacy/prescriptions/${rx.body.id}/dispense`, { witness: 'Ines Duarte' })).status, 422, 'witness must be someone else');
  const ok = await ph.call('POST', `/api/pharmacy/prescriptions/${rx.body.id}/dispense`, { witness: 'Tomas Kerrigan' }); assert.equal(ok.status, 200);
  assert.equal(db.get<any>('SELECT stock FROM drugs WHERE id=?', morphine.id)!.stock, morphine.stock - ok.body.qty);
  assert.ok(db.get("SELECT 1 FROM audit_log WHERE action='controlled.dispense'"));
});
test('laboratory: barcode-gated tracking, abnormal & critical flagging, verification, escalation', async () => {
  const d = await login('doctor'), l = await login('labsci'), pid = demoPatient();
  const o = await d.call('POST', '/api/lab/orders', { patient_id: pid, test_code: 'K', priority: 'stat' }); assert.equal(o.status, 200);
  assert.equal((await l.call('POST', `/api/lab/orders/${o.body.id}/advance`, { barcode: 'AUL00000000' })).status, 409);
  for (const s of ['collected', 'received']) assert.equal((await l.call('POST', `/api/lab/orders/${o.body.id}/advance`, { barcode: o.body.barcode })).body.status, s);
  const res = await l.call('POST', `/api/lab/orders/${o.body.id}/result`, { value: 6.8 }); assert.deepEqual([res.body.flag, res.body.critical], ['HH', true]);
  assert.equal((await l.call('POST', `/api/lab/orders/${o.body.id}/verify`)).status, 200);
  const list = await l.call('GET', '/api/lab/orders'); assert.ok(list.body.orders.find((x: any) => x.id === o.body.id).critical_unacked);
  assert.equal((await d.call('POST', `/api/lab/orders/${o.body.id}/ack-critical`, { note: 'Treated, repeat in 2h' })).status, 200);
  assert.ok(!(await l.call('GET', '/api/lab/orders')).body.orders.find((x: any) => x.id === o.body.id).critical_unacked);
  assert.equal(flagFor(labTest('HGB')!, 5), 'LL'); assert.equal(flagFor(labTest('HGB')!, 11), 'L'); assert.equal(flagFor(labTest('HGB')!, 14), 'N');
});
test('radiology: critical findings raise alerts until acknowledged', async () => {
  const d = await login('doctor'), r = await login('radiologist'), pid = demoPatient();
  const o = await d.call('POST', '/api/radiology/orders', { patient_id: pid, modality: 'XR', body_part: 'Chest', indication: 'Dyspnoea' }); assert.equal(o.status, 200);
  assert.equal((await r.call('POST', `/api/radiology/orders/${o.body.id}/schedule`, { scheduled_at: new Date(Date.now() + 3600_000).toISOString() })).status, 200);
  assert.equal((await r.call('POST', `/api/radiology/orders/${o.body.id}/start`)).status, 200);
  assert.equal((await r.call('POST', `/api/radiology/orders/${o.body.id}/report`, { findings: 'Large pneumothorax', impression: 'Pneumothorax', critical: true })).status, 200);
  const s = await login('superadmin'); const al = (await s.call('GET', '/api/dashboard')).body.alerts; assert.ok(al.some((a: any) => /Critical imaging/.test(a.title)));
  assert.equal((await d.call('POST', `/api/radiology/orders/${o.body.id}/ack-critical`)).status, 200);
  assert.ok(db.get('SELECT study_uid FROM imaging_orders WHERE id=?', o.body.id)!.study_uid.startsWith('2.25.'));
});
test('beds: isolation rule, double-admission guard, transfer, discharge gating', async () => {
  const n = await login('nurse'), s = await login('superadmin');
  const free = db.all<any>("SELECT b.id, b.isolation FROM beds b WHERE b.status='available' AND b.isolation=0 LIMIT 2"), iso = db.get<any>("SELECT id FROM beds WHERE status='available' AND isolation=1")!;
  const p = db.all<any>("SELECT id FROM patients WHERE status='outpatient' LIMIT 3");
  assert.equal((await n.call('POST', `/api/beds/${free[0].id}/assign`, { patient_id: p[0].id, needs_isolation: true })).body.error, 'isolation_mismatch');
  const ok = await n.call('POST', `/api/beds/${free[0].id}/assign`, { patient_id: p[0].id, reason: 'Observation' }); assert.equal(ok.status, 200);
  assert.equal((await n.call('POST', `/api/beds/${free[1].id}/assign`, { patient_id: p[0].id })).body.error, 'already_admitted');
  assert.equal((await n.call('POST', `/api/beds/${free[0].id}/assign`, { patient_id: p[1].id })).body.error, 'bed_unavailable');
  assert.equal((await n.call('POST', `/api/beds/${free[0].id}/transfer`, { to_bed_id: iso.id, reason: 'Isolation needed', needs_isolation: true })).status, 200);
  assert.equal(db.get<any>('SELECT status FROM beds WHERE id=?', free[0].id)!.status, 'cleaning');
  const adm = ok.body.admission_id;
  const early = await s.call('POST', `/api/discharge/${adm}/complete`); assert.equal(early.status, 409); assert.match(early.body.message, /clinical_clearance/);
  // clear every step with a signed discharge note and a follow-up date
  assert.equal((await s.call('POST', `/api/patients/${p[0].id}/notes`, { kind: 'discharge', body: 'Discharge summary text' })).status, 200);
  const noteId = db.get<any>("SELECT id FROM notes WHERE patient_id=? AND kind='discharge'", p[0].id)!.id; assert.equal((await s.call('POST', `/api/notes/${noteId}/sign`)).status, 200);
  assert.equal((await n.call('PATCH', `/api/discharge/${adm}/step`, { step: 'clinical_clearance', done: true })).status, 403, 'nurse cannot give clinical clearance');
  for (const [step, extra] of [['clinical_clearance', {}], ['med_reconciliation', {}], ['billing_clearance', {}], ['documentation', {}], ['follow_up', { follow_up_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10) }]] as const)
    assert.equal((await s.call('PATCH', `/api/discharge/${adm}/step`, { step, done: true, ...extra })).status, 200, step);
  assert.equal((await s.call('POST', `/api/discharge/${adm}/complete`)).status, 200);
  assert.equal(db.get<any>('SELECT status FROM patients WHERE id=?', p[0].id)!.status, 'outpatient');
});
test('radar suggestion applies a real bed assignment for an ED boarder', async () => {
  const s = await login('superadmin'), radar = (await s.call('GET', '/api/radar')).body;
  const sug = radar.suggestions[0]; assert.ok(sug, 'seed has ED patients awaiting admission');
  assert.equal((await (await login('reception')).call('POST', '/api/radar/apply', sug)).status, 403);
  assert.equal((await s.call('POST', '/api/radar/apply', sug)).status, 200);
  assert.equal(db.get<any>('SELECT status FROM ed_visits WHERE id=?', sug.visit_id)!.status, 'admitted');
});
test('ED flow: register, triage, allocate, escalate, ambulance arrival', async () => {
  const n = await login('nurse'), v = await n.call('POST', '/api/ed/visits', { first_name: 'Ed', last_name: 'Walkin', dob: '1980-01-01', sex: 'M', complaint: 'Chest pain' });
  assert.equal(v.status, 200); const t = await n.call('POST', `/api/ed/visits/${v.body.id}/triage`, { esi: 2 }); assert.equal(t.body.target_min, 10);
  const room = db.get<any>("SELECT id FROM ed_rooms WHERE visit_id IS NULL")!;
  assert.equal((await n.call('PATCH', `/api/ed/visits/${v.body.id}/assign`, { room_id: room.id, doctor: 'Dr. Lucas Brandt' })).status, 200);
  assert.equal((await n.call('PATCH', `/api/ed/visits/${v.body.id + 0}/assign`, { room_id: room.id })).status, 200, 're-assign same room same visit ok');
  assert.equal((await n.call('POST', `/api/ed/visits/${v.body.id}/escalate`, { note: 'Deteriorating' })).status, 200);
  const amb = db.get<any>("SELECT id FROM ambulances WHERE status='en_route'")!; assert.equal((await n.call('POST', `/api/ed/ambulances/${amb.id}/arrive`)).status, 200);
  assert.equal((await n.call('POST', `/api/ed/ambulances/${amb.id}/arrive`)).status, 409);
});
test('vitals entry computes NEWS2 and auto-creates an escalation task', async () => {
  const n = await login('nurse'), pid = demoPatient(); const before = db.get<any>('SELECT COUNT(*) c FROM tasks WHERE patient_id=?', pid)!.c;
  const r = await n.call('POST', `/api/patients/${pid}/vitals`, { hr: 135, sbp: 85, dbp: 50, rr: 26, temp: 39.4, spo2: 89 }); assert.equal(r.status, 200); assert.equal(r.body.news2.level, 'high');
  assert.equal(db.get<any>('SELECT COUNT(*) c FROM tasks WHERE patient_id=?', pid)!.c, before + 1);
  assert.equal((await n.call('POST', `/api/patients/${pid}/vitals`, { hr: 500, sbp: 85, dbp: 50, rr: 26, temp: 39.4, spo2: 89 })).status, 422);
  assert.equal(news2({ rr: 16, spo2: 98, sbp: 120, hr: 70, temp: 36.8 }).score, 0); assert.equal(news2({ rr: 25, spo2: 91, sbp: 85, hr: 135, temp: 39.5 }).score, 14);

  const telBase = await n.call('GET', `/api/patients/${pid}/vitals/telemetry`);
  assert.equal(telBase.status, 200);
  assert.equal(telBase.body.has_baseline, true);
  assert.equal(telBase.body.telemetry.hr, 135);
  assert.equal(telBase.body.telemetry.sbp, 85);
  assert.equal(telBase.body.telemetry.spo2, 89);
  assert.ok(telBase.body.telemetry.map > 0);
  assert.ok(telBase.body.telemetry.alarms.some((a: any) => a.code === 'HR_CRIT'));
  assert.ok(telBase.body.telemetry.alarms.some((a: any) => a.code === 'BP_CRIT'));
  assert.ok(telBase.body.telemetry.alarms.some((a: any) => a.code === 'SPO2_CRIT'));
  const telLive = await n.call('GET', `/api/patients/${pid}/vitals/telemetry?live=1`);
  assert.equal(telLive.status, 200);
  assert.ok(telLive.body.telemetry.hr >= 35 && telLive.body.telemetry.sbp >= 60 && telLive.body.telemetry.spo2 >= 60);
  const pat = await login('patient');
  assert.equal((await pat.call('GET', `/api/patients/${pid}/vitals/telemetry`)).status, 403);
});
test('EMR: notes role rules, immutability once signed, signature hash', async () => {
  const d = await login('doctor'), n = await login('nurse'), pid = demoPatient();
  assert.equal((await n.call('POST', `/api/patients/${pid}/notes`, { kind: 'progress', body: 'nurse writing doctor note' })).status, 403);
  const note = await d.call('POST', `/api/patients/${pid}/notes`, { kind: 'progress', body: 'Initial plan documented' }); assert.equal(note.status, 200);
  assert.equal((await d.call('PATCH', `/api/notes/${note.body.id}`, { body: 'Edited plan' })).status, 200);
  const sig = await d.call('POST', `/api/notes/${note.body.id}/sign`); assert.match(sig.body.signature_hash, /^[a-f0-9]{64}$/);
  assert.equal((await d.call('PATCH', `/api/notes/${note.body.id}`, { body: 'Tamper' })).status, 409); assert.equal((await d.call('POST', `/api/notes/${note.body.id}/sign`)).status, 409);
});
test('FHIR export is a Bundle with synthetic tag and core resources', async () => {
  const d = await login('doctor'), r = await d.call('GET', `/api/patients/${demoPatient()}/fhir`);
  assert.equal(r.body.resourceType, 'Bundle'); const types = new Set(r.body.entry.map((e: any) => e.resource.resourceType));
  for (const t of ['Patient', 'AllergyIntolerance', 'Condition', 'Observation', 'MedicationRequest', 'Encounter']) assert.ok(types.has(t), t);
});
test('appointments: slot conflicts, reschedule, cancel frees slot, waiting list candidate', async () => {
  const r = await login('reception'), doc = db.get<any>("SELECT id, department FROM staff WHERE role='Doctor' LIMIT 1")!;
  const date = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10), slots = (await r.call('GET', `/api/appointments/availability?staff_id=${doc.id}&date=${date}`)).body.slots; assert.ok(slots.length > 5);
  const pts = db.all<any>("SELECT id FROM patients WHERE status='outpatient' LIMIT 3"), at = (s: string) => `${date}T${s}:00.000Z`;
  const a = await r.call('POST', '/api/appointments', { patient_id: pts[0].id, staff_id: doc.id, starts_at: at(slots[0]), reason: 'Check-up' }); assert.equal(a.status, 200);
  assert.equal((await r.call('POST', '/api/appointments', { patient_id: pts[1].id, staff_id: doc.id, starts_at: at(slots[0]) })).body.error, 'slot_taken');
  assert.equal((await r.call('POST', '/api/appointments', { patient_id: pts[1].id, staff_id: doc.id, starts_at: `${date}T09:07:00.000Z` })).body.error, 'invalid_slot');
  assert.equal((await r.call('POST', `/api/appointments/${a.body.id}/reschedule`, { starts_at: at(slots[1]) })).status, 200);
  await r.call('POST', '/api/appointments/waiting', { patient_id: pts[2].id, department: doc.department, priority: 'urgent' });
  const idNow = db.get<any>("SELECT id FROM appointments WHERE patient_id=? AND status='scheduled' AND starts_at=?", pts[0].id, at(slots[1]))!.id;
  const c = await r.call('POST', `/api/appointments/${idNow}/cancel`); assert.ok(c.body.waitlist_candidate);
  assert.ok((await r.call('GET', `/api/appointments/availability?staff_id=${doc.id}&date=${date}`)).body.slots.includes(slots[1]));
  const portal = await login('patient'); const b = await portal.call('POST', '/api/portal/appointments', { staff_id: doc.id, starts_at: at(slots[2]), reason: 'Review' }); assert.equal(b.status, 200);
});
test('finance: payments cannot exceed balance; voiding blocked with payments; claims lifecycle', async () => {
  const c = await login('cashier'), a = await login('accountant');
  const inv = db.get<any>("SELECT id, total, paid FROM invoices WHERE status='issued' LIMIT 1")!;
  assert.equal((await c.call('POST', `/api/finance/invoices/${inv.id}/pay`, { amount: inv.total + 1, method: 'cash' })).body.error, 'overpayment');
  assert.equal((await c.call('POST', `/api/finance/invoices/${inv.id}/pay`, { amount: inv.total, method: 'card' })).status, 200);
  assert.equal(db.get<any>('SELECT status FROM invoices WHERE id=?', inv.id)!.status, 'paid');
  assert.equal((await a.call('POST', `/api/finance/invoices/${inv.id}/void`)).body.error, 'has_payments');
  assert.equal((await c.call('POST', '/api/finance/invoices', { patient_id: 1, department: 'X', items: [{ description: 'x', qty: 1, unit_price: 1 }] })).status, 403);
  const draft = db.get<any>("SELECT id FROM claims WHERE status='draft' LIMIT 1")!;
  assert.equal((await a.call('POST', `/api/finance/claims/${draft.id}/decision`, { status: 'paid' })).status, 409);
  assert.equal((await a.call('POST', `/api/finance/claims/${draft.id}/submit`)).status, 200);
  assert.equal((await a.call('POST', `/api/finance/claims/${draft.id}/decision`, { status: 'rejected' })).status, 422);
});
test('workforce: shift conflicts, leave decisions, credentials', async () => {
  const hr = await login('hr'), st = db.get<any>("SELECT id FROM staff WHERE role='Nurse' LIMIT 1")!; const d = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  assert.equal((await hr.call('POST', '/api/hr/shifts', { staff_id: st.id, date: d, type: 'Day' })).status, 200);
  assert.equal((await hr.call('POST', '/api/hr/shifts', { staff_id: st.id, date: d, type: 'Night' })).body.error, 'shift_conflict');
  const lv = db.get<any>("SELECT id FROM leave_requests WHERE status='pending' LIMIT 1")!; assert.equal((await hr.call('POST', `/api/hr/leave/${lv.id}/decision`, { status: 'approved' })).status, 200); assert.equal((await hr.call('POST', `/api/hr/leave/${lv.id}/decision`, { status: 'approved' })).status, 409);
  assert.ok((await hr.call('GET', '/api/hr/credentials')).body.credentials.some((c: any) => c.days_left < 0));
});
test('AURELIA INTELLIGENCE enforces role permissions on every query', async () => {
  const d = await login('doctor'), c = await login('cashier'), ph = await login('pharmacist');
  const q = (cl: any, query: string) => cl.call('POST', '/api/ai/chat', { query });
  assert.equal((await q(d, 'Show me patients awaiting discharge')).body.intent, 'discharge');
  assert.equal((await q(d, 'Which wards are approaching capacity?')).body.intent, 'capacity');
  assert.equal((await q(d, "Summarize today's emergency department activity")).body.intent, 'ed');
  assert.equal((await q(d, 'Find outstanding laboratory results')).body.intent, 'lab');
  const exp = await q(ph, 'Show me expiring pharmacy inventory'); assert.equal(exp.body.intent, 'expiry'); assert.ok(exp.body.table.rows.length);
  const denied = await q(c, 'show me patients awaiting discharge'); assert.equal(denied.body.denied, true); assert.equal(denied.body.table, undefined);
  assert.equal((await q(d, 'show outstanding balances')).body.denied, true, 'doctors have no finance access');
  assert.equal((await q(c, 'show outstanding balances')).body.intent, 'finance');
  assert.equal((await q(d, 'tell me a joke')).body.intent, 'help'); assert.equal((await q(d, 'ward capacity')).body.verified, false);
  const ai = await d.call('GET', `/api/ai/patient/${demoPatient()}`); assert.equal(ai.body.ai.verified, false); assert.match(ai.body.ai.label, /AI-GENERATED/);
  assert.ok(ai.body.ai.checks.some((x: any) => x.type === 'interaction' || x.type === 'lab')); assert.ok(ai.body.ai.risks.length);
  const draft = await d.call('POST', `/api/ai/patient/${demoPatient()}/draft`, { type: 'progress' }); assert.match(draft.body.body, /CLINICIAN TO COMPLETE/);
});
test('universal search is permission-aware', async () => {
  const cashier = await login('cashier'), hr = await login('hr');
  const r = (await cashier.call('GET', '/api/search?q=INV-')).body.groups.map((g: any) => g.type); assert.ok(r.includes('Invoices')); assert.ok(!r.includes('Staff'));
  assert.deepEqual((await hr.call('GET', '/api/search?q=sample')).body.groups.map((g: any) => g.type).filter((t: string) => t === 'Patients'), []);
});
test('admin: user management guards, MFA enrolment + TOTP login', async () => {
  const s = await login('superadmin'), ha = await login('hospadmin');
  assert.equal((await ha.call('GET', '/api/admin/users')).status, 403);
  assert.equal((await s.call('POST', '/api/admin/users', { username: 'newdoc', name: 'New Doctor', email: 'n@example.test', role: 'doctor', password: 'weak' })).status, 422);
  const mk = await s.call('POST', '/api/admin/users', { username: 'newdoc', name: 'New Doctor', email: 'n@example.test', role: 'doctor', password: 'Str0ng-Passphrase-77' }); assert.equal(mk.status, 200);
  const me = db.get<any>("SELECT id FROM users WHERE username='superadmin'")!.id; assert.equal((await s.call('PATCH', `/api/admin/users/${me}`, { active: false })).body.error, 'self_change');
  const u = await login('newdoc', 'Str0ng-Passphrase-77'); const setup = await u.call('POST', '/api/auth/mfa/setup'); assert.equal((await u.call('POST', '/api/auth/mfa/enable', { code: '000000' })).status, 422);
  assert.equal((await u.call('POST', '/api/auth/mfa/enable', { code: totp(setup.body.secret) })).status, 200);
  const c = anon(); const need = await c.call('POST', '/api/auth/login', { username: 'newdoc', password: 'Str0ng-Passphrase-77' }); assert.equal(need.body.error, 'mfa_required');
  assert.equal((await anon().call('POST', '/api/auth/login', { username: 'newdoc', password: 'Str0ng-Passphrase-77', otp: totp(setup.body.secret) })).status, 200);
  await s.call('PATCH', `/api/admin/users/${mk.body.id}`, { active: false }); assert.equal((await u.call('GET', '/api/auth/me')).status, 401, 'deactivation revokes live sessions');
  assert.equal((await u.call('POST', '/api/auth/password', { current: 'x', next: 'y' })).status, 401);
});
test('crypto primitives: RFC 6238 vector, AES-GCM roundtrip/tamper, scrypt', async () => {
  const secret = b32encode(Buffer.from('12345678901234567890')); assert.equal(totp(secret, 59_000), '287082'); assert.equal(totp(secret, 1111111109_000), '081804'); assert.ok(verifyTotp(secret, totp(secret))); assert.ok(!verifyTotp(secret, '12345a'));
  const e = encrypt('secret value')!; assert.equal(decrypt(e), 'secret value'); assert.equal(decrypt(e.slice(0, -3) + 'AAA'), null); assert.notEqual(encrypt('secret value'), e, 'random IV');
  const h = await hashPassword('Correct-Horse-9'); assert.ok(h.startsWith('scrypt$')); assert.ok(await verifyPassword('Correct-Horse-9', h)); assert.ok(!(await verifyPassword('wrong', h)));
});
test('errors and logs never expose patient data; bad input is rejected safely', async () => {
  const d = await login('doctor');
  const r = await d.call('GET', '/api/patients/abc'); assert.equal(r.status, 400); assert.ok(!JSON.stringify(r.body).includes('SELECT'));
  assert.equal((await d.call('GET', '/api/patients/999999')).status, 404);
  const inj = await d.call('GET', `/api/patients?q=${encodeURIComponent("' OR 1=1 --")}`); assert.equal(inj.status, 200); assert.equal(inj.body.patients.length, 0);
  const bad = await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/tasks`, { method: 'POST', headers: { cookie: d.cookie, 'x-csrf-token': d.csrf, 'content-type': 'text/plain', 'x-forwarded-for': '10.1.1.1' }, body: 'x' }); assert.equal(bad.status, 415);
  assert.ok(!db.all<any>('SELECT detail FROM audit_log').some((a) => /Sample|Jordan|SYN-/.test(a.detail || '')), 'audit detail has no PHI');
});
test('queue movement tracker, facility login metadata, government compliance, and crash resilience', async () => {
  const s = await login('superadmin');
  const qAll = await s.call('GET', '/api/queue');
  assert.equal(qAll.status, 200);
  assert.ok(Array.isArray(qAll.body.stages) && qAll.body.stages.length === 6);
  assert.ok(Array.isArray(qAll.body.items) && typeof qAll.body.total === 'number');
  for (const st of ['waiting', 'triage', 'consultation', 'diagnostics', 'pharmacy', 'billing']) {
    assert.ok(qAll.body.stages.some((x: any) => x.id === st && typeof x.count === 'number'), `stage ${st} present`);
  }
  const qWait = await s.call('GET', '/api/queue?stage=waiting');
  assert.equal(qWait.status, 200);
  assert.ok(qWait.body.items.every((e: any) => e.stage === 'waiting'));

  const facClient = anon();
  const facLogin = await facClient.call('POST', '/api/auth/login', { username: 'doctor', password: PW, facility: 'AURELIA-WEST', branch: 'Outpatient Annex' });
  assert.equal(facLogin.status, 200);
  facClient.cookie = (facLogin.headers.get('set-cookie') || '').split(';')[0];
  facClient.csrf = facLogin.body.csrf;
  assert.equal(facLogin.body.user.facility, 'AURELIA-WEST');
  assert.equal(facLogin.body.user.branch, 'Outpatient Annex');
  assert.equal(facLogin.body.user.mflCode, 'MFL-18421');
  assert.ok(facLogin.body.user.facilityName.includes('West'));
  const me = await facClient.call('GET', '/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.facility, 'AURELIA-WEST');
  assert.equal(me.body.user.mflCode, 'MFL-18421');

  const bg = await facClient.call('POST', `/api/patients/${demoPatient()}/break-glass`, { code: 'emergency_life_threat' });
  assert.equal(bg.status, 200);
  assert.ok(db.get("SELECT 1 FROM audit_log WHERE action='phi.break_glass'"), 'break-glass override audited');

  const comp = await s.call('GET', '/api/security/compliance');
  assert.equal(comp.status, 200);
  assert.ok(typeof comp.body.scorePct === 'number' && comp.body.checks.length >= 8);
  assert.ok(comp.body.statutoryReturn.mfl_code && comp.body.statutoryReturn.metrics.registered_patients >= 1);

  const port = (server.address() as any).port;
  const bearerRes = await fetch(`http://127.0.0.1:${port}/api/analytics/facilities?range=30`, {
    headers: { authorization: `Bearer ${facLogin.body.sessionToken || ''}` },
  });
  // doctor does not have analytics:view -> 403, proving Bearer auth authenticated the doctor session without cookie!
  assert.equal(bearerRes.status, 403);

  // Simulate hitting a different serverless instance (e.g. Vercel cold-start / ephemeral /tmp DB)
  // where the `sessions` row does not exist yet: concurrent Patient 360 calls must re-hydrate cleanly instead of 401 logging out.
  db.run('DELETE FROM sessions WHERE user_id=(SELECT id FROM users WHERE username=?)', 'doctor');
  const [pView, pTl] = await Promise.all([
    fetch(`http://127.0.0.1:${port}/api/patients/${demoPatient()}`, { headers: { authorization: `Bearer ${facLogin.body.sessionToken}` } }),
    fetch(`http://127.0.0.1:${port}/api/patients/${demoPatient()}/timeline`, { headers: { authorization: `Bearer ${facLogin.body.sessionToken}` } }),
  ]);
  assert.equal(pView.status, 200, 'patient detail must re-hydrate v2 session across serverless instances');
  assert.equal(pTl.status, 200, 'patient timeline must re-hydrate v2 session across serverless instances');
  const meAfterCold = await fetch(`http://127.0.0.1:${port}/api/auth/me`, { headers: { authorization: `Bearer ${facLogin.body.sessionToken}` } });
  const meAfterBody = await meAfterCold.json() as any;
  assert.equal(meAfterBody.user.facility, 'AURELIA-WEST');
  assert.equal(meAfterBody.user.branch, 'Outpatient Annex');
  const tamperedTok = facLogin.body.sessionToken.slice(0, -4) + 'AAAA';
  const tamperedRes = await fetch(`http://127.0.0.1:${port}/api/patients/${demoPatient()}`, { headers: { authorization: `Bearer ${tamperedTok}` } });
  assert.equal(tamperedRes.status, 401, 'tampered v2 token must be rejected');

  const facStats = await s.call('GET', '/api/analytics/facilities?range=30');
  assert.equal(facStats.status, 200);
  assert.equal(facStats.body.branches.length, 3);
  assert.ok(typeof facStats.body.totals.outpatient_total === 'number' && typeof facStats.body.totals.ed_visits === 'number');

  const ha = await login('hospadmin');
  const objB64 = Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n', 'utf8').toString('base64');
  const docDeniedRender = await facClient.call('POST', '/api/twin/render', { label: 'Unauth', filename: 'x.obj', data_base64: objB64 });
  assert.equal(docDeniedRender.status, 403, 'clinicians cannot upload 3D hyper-renders');
  const upRender = await ha.call('POST', '/api/twin/render', {
    label: 'Hospital Admin Campus OBJ',
    filename: 'campus.obj',
    mode: 'backdrop',
    opacity: 0.8,
    scale: 1.15,
    offset_x: 1.5,
    offset_y: -0.5,
    offset_z: 2.0,
    rotation_deg: 45,
    target_floor: 2,
    mapping: { zones: { ed: { floor: 1, x: -3.5, z: 2.0, scale: 1.1 } } },
    data_base64: objB64,
  });
  assert.equal(upRender.status, 200);
  const twinWithRender = await facClient.call('GET', '/api/twin');
  assert.equal(twinWithRender.status, 200);
  assert.equal(twinWithRender.body.active_render.label, 'Hospital Admin Campus OBJ');
  assert.equal(twinWithRender.body.active_render.offset_x, 1.5);
  assert.equal(twinWithRender.body.active_render.rotation_deg, 45);
  assert.equal(twinWithRender.body.active_render.target_floor, 2);
  assert.equal(twinWithRender.body.active_render.mapping?.zones?.ed?.x, -3.5);
  assert.equal((await s.call('PATCH', `/api/twin/render/${upRender.body.id}`, {
    mode: 'overlay',
    opacity: 0.6,
    rotation_deg: -30,
    mapping: { zones: { theatres: { floor: 3, x: 4, z: -2 } } },
  })).status, 200);
  const twinPatched = await facClient.call('GET', '/api/twin');
  assert.equal(twinPatched.body.active_render.mode, 'overlay');
  assert.equal(twinPatched.body.active_render.rotation_deg, -30);
  assert.equal(twinPatched.body.active_render.mapping?.zones?.theatres?.floor, 3);
  assert.equal((await ha.call('PATCH', '/api/twin/render/abc', { mode: 'overlay' })).status, 400);
  assert.equal((await ha.call('POST', '/api/twin/render', {
    label: 'Bad GLB',
    filename: 'bad.glb',
    data_base64: Buffer.from('NOT_A_GLB_HEADER_1234', 'utf8').toString('base64'),
  })).status, 422);
  assert.equal((await ha.call('POST', '/api/twin/render', {
    label: 'External GLTF',
    filename: 'ext.gltf',
    data_base64: Buffer.from(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'scene.bin', byteLength: 16 }] }), 'utf8').toString('base64'),
  })).status, 422);
  assert.equal((await s.call('DELETE', `/api/twin/render/${upRender.body.id}`)).status, 200);

  const badPct = await fetch(`http://127.0.0.1:${port}/%E0%A4%A`);
  assert.equal(badPct.status, 400);
  const badJson = await fetch(`http://127.0.0.1:${port}/api/tasks`, {
    method: 'POST',
    headers: { cookie: s.cookie, 'x-csrf-token': s.csrf, 'content-type': 'application/json' },
    body: '{bad-json',
  });
  assert.equal(badJson.status, 400);

  const doc = db.get<any>("SELECT id FROM staff WHERE role='Doctor' LIMIT 1")!;
  const badDate = await s.call('POST', '/api/appointments', { patient_id: demoPatient(), staff_id: doc.id, starts_at: 'not-a-date' });
  assert.equal(badDate.status, 422);
  assert.equal(await verifyPassword('x', 'corrupt-hash'), false);
  assert.equal(await verifyPassword('x', 'scrypt$NaN$1$1$00$00'), false);
});
test('audit log: append-only triggers and tamper detection (run last)', async () => {
  assert.ok(db.get<any>('SELECT COUNT(*) c FROM audit_log')!.c > 50); assert.deepEqual(verifyChain().ok, true);
  assert.throws(() => db.run("UPDATE audit_log SET outcome='ok' WHERE seq=1"), /append-only/); assert.throws(() => db.run('DELETE FROM audit_log WHERE seq=1'), /append-only/);
  db.db.exec('DROP TRIGGER audit_no_update'); db.run("UPDATE audit_log SET username='mallory' WHERE seq=5");
  const v = verifyChain(); assert.equal(v.ok, false); assert.equal(v.brokenAt, 5);
  const s = await login('superadmin'); assert.equal((await s.call('GET', '/api/security/audit/verify')).body.ok, false);
});
