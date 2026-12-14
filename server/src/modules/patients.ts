import { z } from 'zod';
import { GET, POST, PATCH, PUT, HttpError } from '../http.ts';
import { all, get, run, insert, update, now, tx } from '../db.ts';
import { encrypt, decrypt, mask, sha256 } from '../crypto.ts';
import { audit } from '../audit.ts';
import { can } from '../rbac.ts';
import { int, like, patientOr404, touch, safePatient, latestVitals, currentAdmission, fullName } from '../lib.ts';
import { mrnFor, news2, ageFrom } from '../knowledge.ts';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const patientSchema = z.object({
  first_name: z.string().trim().min(1).max(60), last_name: z.string().trim().min(1).max(60), dob: date.refine((d) => Number.isFinite(Date.parse(d)) && new Date(d) <= new Date(), 'must be a valid past date'),
  sex: z.enum(['F', 'M', 'X']), phone: z.string().max(30).optional(), email: z.string().email().max(120).optional().or(z.literal('')), address: z.string().max(200).optional(),
  blood_group: z.enum(['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-']).optional(), language: z.string().max(40).optional(), national_id: z.string().max(40).optional(), force: z.boolean().optional(),
});

GET('/api/patients', 'patients:read', (c) => {
  const q = (c.query.q || '').trim(), st = c.query.status;
  const rows = all(`SELECT p.id, p.mrn, p.first_name, p.last_name, p.dob, p.sex, p.status, p.phone,
      (SELECT w.name||' / '||b.label FROM admissions a JOIN beds b ON b.id=a.bed_id JOIN wards w ON w.id=a.ward_id WHERE a.patient_id=p.id AND a.status<>'discharged' LIMIT 1) location,
      (SELECT COUNT(*) FROM allergies al WHERE al.patient_id=p.id) allergies
    FROM patients p WHERE (?='' OR p.first_name||' '||p.last_name LIKE ? ESCAPE '\\' OR p.mrn LIKE ? ESCAPE '\\') AND (?='' OR p.status=?) ORDER BY p.last_name, p.first_name LIMIT 200`, q, like(q), like(q), st || '', st || '');
  audit(c.actor(), 'patient.search', 'patient', null, 'ok', q ? 'with_query' : 'list');
  return { patients: rows.map((r: any) => ({ ...r, age: ageFrom(r.dob) })) };
});

POST('/api/patients', 'patients:write', (c) => {
  const b = c.parse(patientSchema);
  if (!b.force && get('SELECT 1 FROM patients WHERE lower(first_name)=lower(?) AND lower(last_name)=lower(?) AND dob=?', b.first_name, b.last_name, b.dob))
    throw new HttpError(409, 'possible_duplicate', 'A patient with the same name and date of birth exists. Confirm to register anyway.');
  const id = tx(() => {
    const next = (get<{ n: number }>('SELECT COALESCE(MAX(id),0)+1 n FROM patients')!).n;
    const pid = insert('patients', { mrn: mrnFor(next + 1000), national_id_enc: encrypt(b.national_id), first_name: b.first_name, last_name: b.last_name, dob: b.dob, sex: b.sex, phone: b.phone, email: b.email || null, address: b.address, blood_group: b.blood_group, language: b.language || 'English', status: 'outpatient', created_at: now() });
    for (const t of ['treatment', 'data_sharing', 'research', 'telehealth', 'marketing']) insert('consents', { patient_id: pid, type: t, granted: 0, updated_at: now(), updated_by: c.user!.username });
    return pid;
  });
  audit(c.actor(), 'patient.register', 'patient', id);
  return { id, mrn: get<any>('SELECT mrn FROM patients WHERE id=?', id)!.mrn };
});

GET('/api/patients/:id', 'patients:read', (c) => {
  const id = int(c.params.id), p = patientOr404(id), role = c.user!.role;
  touch(c, id);
  const ins = all('SELECT * FROM insurance WHERE patient_id=?', id).map((i: any) => ({ ...i, policy_no_enc: undefined, policy_no_masked: mask(decrypt(i.policy_no_enc), 4) }));
  const out: any = {
    patient: { ...safePatient(p), age: ageFrom(p.dob) },
    allergies: all('SELECT * FROM allergies WHERE patient_id=?', id), conditions: all('SELECT * FROM conditions WHERE patient_id=? ORDER BY status, onset DESC', id),
    contacts: all('SELECT * FROM emergency_contacts WHERE patient_id=?', id), insurance: ins, consents: all('SELECT * FROM consents WHERE patient_id=? ORDER BY type', id),
    documents: all('SELECT * FROM documents WHERE patient_id=? ORDER BY created_at DESC', id), admissions: all('SELECT a.*, w.name ward FROM admissions a LEFT JOIN wards w ON w.id=a.ward_id WHERE a.patient_id=? ORDER BY admitted_at DESC', id),
    current: currentAdmission(id), vitals: latestVitals(id),
    ed_visits: all('SELECT id, arrived_at, complaint, esi, status FROM ed_visits WHERE patient_id=? ORDER BY arrived_at DESC LIMIT 5', id),
    appointments: all('SELECT a.id, a.starts_at, a.status, a.reason, a.department, s.name doctor FROM appointments a JOIN staff s ON s.id=a.staff_id WHERE a.patient_id=? ORDER BY a.starts_at DESC LIMIT 6', id),
  };
  if (can(role, 'pharm:read')) out.medications = all('SELECT p.id, d.name, p.dose, p.frequency, p.status, p.created_at FROM prescriptions p JOIN drugs d ON d.id=p.drug_id WHERE p.patient_id=? AND p.status<>? ORDER BY p.created_at DESC', id, 'cancelled');
  if (can(role, 'lab:read')) out.labs = all('SELECT id, test_name, value, unit, flag, status, ordered_at, resulted_at FROM lab_orders WHERE patient_id=? ORDER BY ordered_at DESC LIMIT 12', id);
  if (can(role, 'rad:read')) out.imaging = all('SELECT id, modality, body_part, status, critical, requested_at FROM imaging_orders WHERE patient_id=? ORDER BY requested_at DESC LIMIT 8', id);
  if (can(role, 'fin:read')) out.billing = get('SELECT COALESCE(SUM(total),0) billed, COALESCE(SUM(paid),0) paid, COUNT(*) invoices FROM invoices WHERE patient_id=? AND status<>?', id, 'void');
  return out;
});

PATCH('/api/patients/:id', 'patients:write', (c) => {
  const id = int(c.params.id); patientOr404(id);
  const b = c.parse(patientSchema.partial().omit({ force: true, national_id: true }));
  update('patients', id, Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)));
  audit(c.actor(), 'patient.update', 'patient', id, 'ok', Object.keys(b).join(',')); return { ok: true };
});

POST('/api/patients/:id/allergies', 'patients:write', (c) => {
  const id = int(c.params.id); patientOr404(id);
  const b = c.parse(z.object({ substance: z.string().trim().min(2).max(80), reaction: z.string().max(120).optional(), severity: z.enum(['mild', 'moderate', 'severe']) }));
  const aid = insert('allergies', { patient_id: id, ...b }); audit(c.actor(), 'allergy.add', 'patient', id); return { id: aid };
});
POST('/api/patients/:id/conditions', 'emr:write', (c) => {
  const id = int(c.params.id); patientOr404(id);
  const b = c.parse(z.object({ name: z.string().trim().min(2).max(120), icd10: z.string().max(12).optional(), status: z.enum(['active', 'resolved', 'chronic']).default('active') }));
  const cid = insert('conditions', { patient_id: id, ...b, onset: now().slice(0, 10) }); audit(c.actor(), 'diagnosis.add', 'patient', id); return { id: cid };
});
POST('/api/patients/:id/contacts', 'patients:write', (c) => {
  const id = int(c.params.id); patientOr404(id);
  const b = c.parse(z.object({ name: z.string().trim().min(2).max(80), relation: z.string().max(40), phone: z.string().max(30) }));
  return { id: insert('emergency_contacts', { patient_id: id, ...b }) };
});
POST('/api/patients/:id/insurance', 'patients:write', (c) => {
  const id = int(c.params.id); patientOr404(id);
  const b = c.parse(z.object({ provider: z.string().min(2).max(80), policy_no: z.string().min(4).max(40), plan: z.string().max(40).optional(), coverage_pct: z.number().int().min(0).max(100).default(80) }));
  const iid = insert('insurance', { patient_id: id, provider: b.provider, policy_no_enc: encrypt(b.policy_no), plan: b.plan, coverage_pct: b.coverage_pct, status: 'unverified' });
  audit(c.actor(), 'insurance.add', 'patient', id); return { id: iid };
});
PUT('/api/patients/:id/consents', 'patients:write', (c) => {
  const id = int(c.params.id); patientOr404(id);
  const b = c.parse(z.object({ type: z.enum(['treatment', 'data_sharing', 'research', 'telehealth', 'marketing']), granted: z.boolean() }));
  run('INSERT INTO consents (patient_id,type,granted,updated_at,updated_by) VALUES (?,?,?,?,?) ON CONFLICT(patient_id,type) DO UPDATE SET granted=excluded.granted, updated_at=excluded.updated_at, updated_by=excluded.updated_by', id, b.type, b.granted, now(), c.user!.username);
  audit(c.actor(), 'consent.update', 'patient', id, 'ok', `${b.type}=${b.granted}`); return { ok: true };
});
POST('/api/patients/:id/documents', 'patients:write', (c) => {
  const id = int(c.params.id); patientOr404(id);
  const b = c.parse(z.object({ name: z.string().trim().min(3).max(120), kind: z.string().max(20).default('pdf'), content_base64: z.string().max(700_000).optional() }));
  // Metadata + SHA-256 are stored. File bytes belong in encrypted object storage (see docs/SECURITY.md).
  const bytes = Buffer.from(b.content_base64 || '', 'base64');
  const did = insert('documents', { patient_id: id, name: b.name, kind: b.kind, size_kb: Math.max(1, Math.round(bytes.length / 1024)), sha256: sha256(b.content_base64 || b.name + now()), uploaded_by: c.user!.name, created_at: now() });
  audit(c.actor(), 'document.add', 'patient', id); return { id: did };
});

// ---------- Patient Journey Intelligence ----------
GET('/api/patients/:id/timeline', 'patients:read', (c) => {
  const id = int(c.params.id), p = patientOr404(id); touch(c, id, 'patient.timeline');
  type E = { ts: string; phase: string; kind: string; title: string; detail?: string; severity?: string };
  const ev: E[] = [{ ts: p.created_at, phase: 'registration', kind: 'registration', title: 'Registered', detail: `MRN ${p.mrn}` }];
  for (const a of all('SELECT * FROM appointments WHERE patient_id=?', id)) ev.push({ ts: a.starts_at, phase: new Date(a.starts_at) > new Date() ? 'follow-up' : 'treatment', kind: 'appointment', title: `Appointment · ${a.department}`, detail: `${a.reason} — ${a.status}` });
  for (const e of all('SELECT * FROM ed_visits WHERE patient_id=?', id)) {
    ev.push({ ts: e.arrived_at, phase: 'treatment', kind: 'ed', title: 'Emergency arrival', detail: `${e.complaint} (${e.arrival_mode})`, severity: e.esi && e.esi <= 2 ? 'high' : undefined });
    if (e.triaged_at) ev.push({ ts: e.triaged_at, phase: 'treatment', kind: 'ed', title: `Triaged ESI ${e.esi}` }); if (e.seen_at) ev.push({ ts: e.seen_at, phase: 'treatment', kind: 'ed', title: 'Seen by clinician', detail: e.doctor });
  }
  for (const a of all('SELECT a.*, w.name ward FROM admissions a LEFT JOIN wards w ON w.id=a.ward_id WHERE a.patient_id=?', id)) {
    ev.push({ ts: a.admitted_at, phase: 'admission', kind: 'admission', title: `Admitted · ${a.ward ?? ''}`, detail: a.reason });
    if (a.status === 'pending_discharge') ev.push({ ts: now(), phase: 'discharge', kind: 'discharge', title: 'Discharge in progress', detail: 'Discharge orchestrator active' });
    if (a.discharged_at) ev.push({ ts: a.discharged_at, phase: 'discharge', kind: 'discharge', title: 'Discharged' });
  }
  for (const t of all('SELECT * FROM transfers WHERE patient_id=?', id)) ev.push({ ts: t.at, phase: 'admission', kind: 'transfer', title: 'Bed transfer', detail: t.reason });
  for (const n of all('SELECT * FROM notes WHERE patient_id=?', id)) ev.push({ ts: n.created_at, phase: 'treatment', kind: 'note', title: `${n.kind ? n.kind[0].toUpperCase() + n.kind.slice(1) : 'Clinical'} note`, detail: `${n.author}${n.signed ? ' · signed' : ' · unsigned'}` });
  for (const l of all('SELECT * FROM lab_orders WHERE patient_id=?', id)) { ev.push({ ts: l.ordered_at, phase: 'treatment', kind: 'lab', title: `Lab ordered · ${l.test_name}` }); if (l.resulted_at) ev.push({ ts: l.resulted_at, phase: 'treatment', kind: 'lab', title: `Result · ${l.test_name} ${l.value} ${l.unit}`, detail: l.flag, severity: l.flag === 'LL' || l.flag === 'HH' ? 'critical' : l.flag !== 'N' ? 'abnormal' : undefined }); }
  for (const i of all('SELECT * FROM imaging_orders WHERE patient_id=?', id)) { ev.push({ ts: i.requested_at, phase: 'treatment', kind: 'imaging', title: `${i.modality} ${i.body_part} requested` }); if (i.reported_at) ev.push({ ts: i.reported_at, phase: 'treatment', kind: 'imaging', title: `${i.modality} ${i.body_part} reported`, severity: i.critical ? 'critical' : undefined }); }
  for (const r of all('SELECT p.*, d.name drug FROM prescriptions p JOIN drugs d ON d.id=p.drug_id WHERE p.patient_id=?', id)) ev.push({ ts: r.dispensed_at || r.created_at, phase: 'treatment', kind: 'medication', title: `${r.status === 'dispensed' ? 'Dispensed' : 'Prescribed'} · ${r.drug}`, detail: r.dose });
  for (const v of all('SELECT * FROM invoices WHERE patient_id=?', id)) ev.push({ ts: v.issued_at, phase: 'discharge', kind: 'billing', title: `Invoice ${v.number}`, detail: `${v.status}` });
  ev.sort((a, b) => a.ts.localeCompare(b.ts));
  return { events: ev };
});

// ---------- EMR ----------
GET('/api/patients/:id/emr', 'emr:read', (c) => {
  const id = int(c.params.id); patientOr404(id); touch(c, id, 'emr.view');
  const vitals = all('SELECT * FROM vitals WHERE patient_id=? ORDER BY recorded_at DESC LIMIT 30', id).map((v: any) => ({ ...v, news2: news2(v) }));
  return {
    notes: all('SELECT * FROM notes WHERE patient_id=? ORDER BY created_at DESC', id), vitals, conditions: all('SELECT * FROM conditions WHERE patient_id=?', id), allergies: all('SELECT * FROM allergies WHERE patient_id=?', id),
    medications: can(c.user!.role, 'pharm:read') ? all('SELECT p.*, d.name drug, d.generic, d.controlled FROM prescriptions p JOIN drugs d ON d.id=p.drug_id WHERE p.patient_id=? ORDER BY p.created_at DESC', id) : [],
    labs: can(c.user!.role, 'lab:read') ? all('SELECT * FROM lab_orders WHERE patient_id=? ORDER BY ordered_at DESC', id) : [],
    imaging: can(c.user!.role, 'rad:read') ? all('SELECT * FROM imaging_orders WHERE patient_id=? ORDER BY requested_at DESC', id) : [],
    documents: all('SELECT * FROM documents WHERE patient_id=? ORDER BY created_at DESC', id),
    trail: all("SELECT ts, username, role, action, outcome FROM audit_log WHERE entity='patient' AND entity_id=? ORDER BY seq DESC LIMIT 25", String(id)),
  };
});

const NOTE_KINDS: Record<string, string[]> = { doctor: ['progress', 'consult', 'procedure', 'discharge'], medical_director: ['progress', 'consult'], nurse: ['nursing'], super_admin: ['progress', 'nursing', 'consult', 'procedure', 'discharge'] };
POST('/api/patients/:id/notes', 'emr:write', (c) => {
  const id = int(c.params.id), p = patientOr404(id);
  const b = c.parse(z.object({ kind: z.enum(['progress', 'consult', 'nursing', 'procedure', 'discharge']), body: z.string().trim().min(3).max(8000), ai_assisted: z.boolean().default(false) }));
  if (!(NOTE_KINDS[c.user!.role] || []).includes(b.kind)) throw new HttpError(403, 'forbidden', `Your role cannot author ${b.kind} notes`);
  const nid = insert('notes', { patient_id: id, author: c.user!.name, author_role: c.user!.role, kind: b.kind, body: b.body, ai_assisted: b.ai_assisted, created_at: now() });
  audit(c.actor(), 'note.create', 'patient', id, 'ok', `note=${nid}${b.ai_assisted ? ';ai_assisted' : ''}`); void p; return { id: nid };
});
PATCH('/api/notes/:id', 'emr:write', (c) => {
  const n = get('SELECT * FROM notes WHERE id=?', int(c.params.id)); if (!n) throw new HttpError(404, 'not_found');
  if (n.signed) throw new HttpError(409, 'note_locked', 'Signed notes are immutable — add an addendum instead');
  if (n.author !== c.user!.name) throw new HttpError(403, 'forbidden', 'Only the author can edit an unsigned note');
  const b = c.parse(z.object({ body: z.string().trim().min(3).max(8000) })); update('notes', n.id, { body: b.body });
  audit(c.actor(), 'note.edit', 'patient', n.patient_id, 'ok', `note=${n.id}`); return { ok: true };
});
POST('/api/notes/:id/sign', 'emr:sign', (c) => {
  const n = get('SELECT * FROM notes WHERE id=?', int(c.params.id)); if (!n) throw new HttpError(404, 'not_found');
  if (n.signed) throw new HttpError(409, 'already_signed');
  const at = now(), h = sha256(`${n.id}|${n.patient_id}|${n.author}|${n.body}|${c.user!.username}|${at}`);
  update('notes', n.id, { signed: 1, signed_at: at, signature_hash: h });
  audit(c.actor(), 'note.sign', 'patient', n.patient_id, 'ok', `note=${n.id}`); return { signature_hash: h, signed_at: at };
});

POST('/api/patients/:id/vitals', 'emr:write', (c) => {
  const id = int(c.params.id); patientOr404(id);
  const b = c.parse(z.object({ hr: z.number().int().min(20).max(250), sbp: z.number().int().min(40).max(280), dbp: z.number().int().min(20).max(180), rr: z.number().int().min(4).max(60), temp: z.number().min(30).max(43), spo2: z.number().int().min(50).max(100) }));
  const vid = insert('vitals', { patient_id: id, recorded_at: now(), ...b, recorded_by: c.user!.name });
  const score = news2(b);
  if (score.level === 'medium' || score.level === 'high') {
    const adm = currentAdmission(id);
    insert('tasks', { patient_id: id, ward_id: adm?.ward_id ?? null, text: `NEWS2 ${score.score} (${score.level}): ${score.response}`, due_at: now(), priority: 'high', created_by: 'AURELIA early-warning rule' });
  }
  audit(c.actor(), 'vitals.record', 'patient', id, 'ok', `news2=${score.score}`); return { id: vid, news2: score };
});

GET('/api/patients/:id/vitals/telemetry', 'emr:read', (c) => {
  const id = int(c.params.id); patientOr404(id);
  const rows = all('SELECT * FROM vitals WHERE patient_id=? ORDER BY recorded_at DESC LIMIT 20', id);
  const latest = rows[0] ?? { id: 0, patient_id: id, hr: 76, sbp: 120, dbp: 76, rr: 16, temp: 36.8, spo2: 98, recorded_at: now(), recorded_by: 'Default baseline' };
  const live = c.query.live === '1';
  const t = Date.now() / 1000;
  const p = id * 1.37;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
  const hrDelta = live ? Math.round(Math.sin(t * 0.9 + p) * 2 + Math.cos(t * 0.37 + p) * 1.2) : 0;
  const sbpDelta = live ? Math.round(Math.sin(t * 0.45 + p * 0.7) * 2.5 + Math.cos(t * 0.21 + p) * 1.2) : 0;
  const dbpDelta = live ? Math.round(Math.sin(t * 0.45 + p * 0.7 + 0.4) * 1.8) : 0;
  const spo2Delta = live ? (Math.sin(t * 0.31 + p * 1.1) > 0.72 ? -1 : Math.sin(t * 0.27 + p) > 0.8 ? 1 : 0) : 0;
  const rrDelta = live ? (Math.sin(t * 0.25 + p) > 0.75 ? 1 : Math.sin(t * 0.25 + p) < -0.75 ? -1 : 0) : 0;

  const hr = clamp(Number(latest.hr) + hrDelta, 35, 220);
  const sbp = clamp(Number(latest.sbp) + sbpDelta, 60, 240);
  const dbp = clamp(Number(latest.dbp) + dbpDelta, 35, Math.max(40, sbp - 15));
  const spo2 = clamp(Number(latest.spo2) + spo2Delta, 60, 100);
  const rr = clamp(Number(latest.rr) + rrDelta, 6, 48);
  const temp = Number(latest.temp);
  const map = Math.round((sbp + 2 * dbp) / 3);
  const pulse_pressure = Math.max(10, sbp - dbp);
  const score = news2({ hr, sbp, rr, temp, spo2 });

  const alarms: { code: string; param: 'hr' | 'bp' | 'spo2'; severity: 'critical' | 'warning'; message: string }[] = [];
  if (hr > 130 || hr < 45) alarms.push({ code: 'HR_CRIT', param: 'hr', severity: 'critical', message: hr > 130 ? `Severe tachycardia (${hr} bpm)` : `Severe bradycardia (${hr} bpm)` });
  else if (hr > 100 || hr < 55) alarms.push({ code: 'HR_WARN', param: 'hr', severity: 'warning', message: hr > 100 ? `Elevated HR (${hr} bpm)` : `Low HR (${hr} bpm)` });

  if (sbp < 90 || sbp >= 180) alarms.push({ code: 'BP_CRIT', param: 'bp', severity: 'critical', message: sbp < 90 ? `Hypotension (${sbp}/${dbp} mmHg)` : `Hypertensive crisis (${sbp}/${dbp} mmHg)` });
  else if (sbp < 100 || sbp >= 150) alarms.push({ code: 'BP_WARN', param: 'bp', severity: 'warning', message: sbp < 100 ? `Borderline low BP (${sbp}/${dbp} mmHg)` : `Elevated BP (${sbp}/${dbp} mmHg)` });

  if (spo2 < 92) alarms.push({ code: 'SPO2_CRIT', param: 'spo2', severity: 'critical', message: `Critical hypoxia (SpO₂ ${spo2}%)` });
  else if (spo2 < 95) alarms.push({ code: 'SPO2_WARN', param: 'spo2', severity: 'warning', message: `Low oxygen saturation (SpO₂ ${spo2}%)` });

  return {
    has_baseline: rows.length > 0,
    baseline: { ...latest, news2: news2(latest) },
    telemetry: {
      hr, sbp, dbp, rr, temp, spo2, map, pulse_pressure,
      news2: score,
      delta: {
        hr: hr - Number(latest.hr),
        sbp: sbp - Number(latest.sbp),
        dbp: dbp - Number(latest.dbp),
        spo2: spo2 - Number(latest.spo2),
      },
      alarms,
      thresholds: { hr: [60, 100], sbp: [90, 140], dbp: [60, 90], spo2: [95, 100] },
      source: rows.length > 0 ? 'Bedside telemetry (derived from recorded baseline)' : 'Bedside telemetry (default admission baseline)',
      server_ts: now(),
    },
    history: [...rows].reverse().map((r: any) => ({ id: r.id, recorded_at: r.recorded_at, hr: r.hr, sbp: r.sbp, dbp: r.dbp, spo2: r.spo2, rr: r.rr, temp: r.temp, news2: news2(r) })),
  };
});

// ---------- FHIR R4-shaped export (not profile-validated) ----------
GET('/api/patients/:id/fhir', 'emr:read', (c) => {
  const id = int(c.params.id), p = patientOr404(id); touch(c, id, 'fhir.export');
  const ref = `Patient/${id}`, E: any[] = [];
  E.push({ resourceType: 'Patient', id: String(id), identifier: [{ system: 'urn:aurelia:mrn', value: p.mrn }], name: [{ family: p.last_name, given: [p.first_name] }], gender: p.sex === 'F' ? 'female' : p.sex === 'M' ? 'male' : 'other', birthDate: p.dob });
  for (const a of all('SELECT * FROM allergies WHERE patient_id=?', id)) E.push({ resourceType: 'AllergyIntolerance', id: `a${a.id}`, patient: { reference: ref }, code: { text: a.substance }, criticality: a.severity === 'severe' ? 'high' : 'low', reaction: [{ manifestation: [{ text: a.reaction }] }] });
  for (const k of all('SELECT * FROM conditions WHERE patient_id=?', id)) E.push({ resourceType: 'Condition', id: `c${k.id}`, subject: { reference: ref }, clinicalStatus: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: k.status === 'resolved' ? 'resolved' : 'active' }] }, code: { coding: k.icd10 ? [{ system: 'http://hl7.org/fhir/sid/icd-10', code: k.icd10 }] : [], text: k.name } });
  const LOINC: Record<string, [string, string, string]> = { hr: ['8867-4', 'Heart rate', '/min'], sbp: ['8480-6', 'Systolic blood pressure', 'mm[Hg]'], dbp: ['8462-4', 'Diastolic blood pressure', 'mm[Hg]'], rr: ['9279-1', 'Respiratory rate', '/min'], temp: ['8310-5', 'Body temperature', 'Cel'], spo2: ['59408-5', 'Oxygen saturation', '%'] };
  for (const v of all('SELECT * FROM vitals WHERE patient_id=? ORDER BY recorded_at DESC LIMIT 5', id)) for (const [k, [code, d, u]] of Object.entries(LOINC)) if (v[k] != null) E.push({ resourceType: 'Observation', id: `v${v.id}-${k}`, status: 'final', category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'vital-signs' }] }], code: { coding: [{ system: 'http://loinc.org', code, display: d }] }, subject: { reference: ref }, effectiveDateTime: v.recorded_at, valueQuantity: { value: v[k], unit: u } });
  for (const l of all("SELECT * FROM lab_orders WHERE patient_id=? AND value IS NOT NULL", id)) E.push({ resourceType: 'Observation', id: `l${l.id}`, status: l.status === 'verified' ? 'final' : 'preliminary', category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }], code: { coding: [{ system: 'urn:aurelia:lab', code: l.test_code }], text: l.test_name }, subject: { reference: ref }, effectiveDateTime: l.resulted_at, valueQuantity: { value: l.value, unit: l.unit }, interpretation: [{ coding: [{ code: l.flag }] }] });
  for (const r of all('SELECT p.*, d.name drug FROM prescriptions p JOIN drugs d ON d.id=p.drug_id WHERE p.patient_id=? AND p.status<>?', id, 'cancelled')) E.push({ resourceType: 'MedicationRequest', id: `m${r.id}`, status: r.status === 'dispensed' ? 'completed' : 'active', intent: 'order', medicationCodeableConcept: { text: r.drug }, subject: { reference: ref }, authoredOn: r.created_at, dosageInstruction: [{ text: `${r.dose} ${r.frequency ?? ''}` }] });
  for (const a of all('SELECT * FROM admissions WHERE patient_id=?', id)) E.push({ resourceType: 'Encounter', id: `e${a.id}`, status: a.status === 'discharged' ? 'finished' : 'in-progress', class: { code: 'IMP' }, subject: { reference: ref }, period: { start: a.admitted_at, end: a.discharged_at ?? undefined }, reasonCode: [{ text: a.reason }] });
  return { resourceType: 'Bundle', type: 'collection', timestamp: now(), meta: { tag: [{ code: 'SYNTHETIC', display: 'Synthetic demonstration data; FHIR R4-shaped, not profile-validated' }] }, entry: E.map((resource) => ({ resource })) };
});

POST('/api/patients/:id/break-glass', 'emr:read', (c) => {
  const id = int(c.params.id); patientOr404(id);
  const b = c.parse(z.object({ code: z.enum(['emergency_life_threat', 'unconscious_patient', 'stat_consultation', 'statutory_audit']), note: z.string().trim().max(200).optional() }));
  audit(c.actor(), 'phi.break_glass', 'patient', id, 'ok', `reason_code=${b.code}`);
  return { ok: true, logged_at: now(), reason_code: b.code };
});

// ---------- Patient portal (role: patient) ----------
const self = (c: any) => { const pid = c.user.patient_id; if (!pid) throw new HttpError(403, 'no_patient_link'); return pid as number; };
GET('/api/portal/me', 'portal:self', (c) => {
  const id = self(c), p = patientOr404(id); audit(c.actor(), 'portal.view', 'patient', id);
  const inv = all('SELECT * FROM invoices WHERE patient_id=? ORDER BY issued_at DESC', id);
  return {
    patient: { ...safePatient(p), age: ageFrom(p.dob) }, allergies: all('SELECT * FROM allergies WHERE patient_id=?', id), conditions: all('SELECT name,status FROM conditions WHERE patient_id=?', id),
    appointments: all('SELECT a.id, a.starts_at, a.status, a.reason, a.department, s.name doctor FROM appointments a JOIN staff s ON s.id=a.staff_id WHERE a.patient_id=? ORDER BY a.starts_at DESC', id),
    labs: all("SELECT test_name, value, unit, flag, resulted_at FROM lab_orders WHERE patient_id=? AND status='verified' ORDER BY resulted_at DESC LIMIT 10", id),
    medications: all("SELECT d.name, p.dose, p.frequency FROM prescriptions p JOIN drugs d ON d.id=p.drug_id WHERE p.patient_id=? AND p.status IN ('dispensed','verified')", id),
    invoices: inv.map((i: any) => ({ number: i.number, issued_at: i.issued_at, total: i.total, paid: i.paid, status: i.status })), balance: inv.reduce((s: number, i: any) => s + (i.total - i.paid), 0),
    consents: all('SELECT type, granted, updated_at FROM consents WHERE patient_id=?', id),
    accessLog: all("SELECT ts, role, action FROM audit_log WHERE entity='patient' AND entity_id=? AND (action LIKE 'patient.%' OR action LIKE 'emr.%') ORDER BY seq DESC LIMIT 15", String(id)),
    departments: [...new Set(all('SELECT department FROM staff WHERE role=?', 'Doctor').map((x: any) => x.department))],
  };
});
PUT('/api/portal/consents', 'portal:self', (c) => {
  const id = self(c), b = c.parse(z.object({ type: z.enum(['data_sharing', 'research', 'telehealth', 'marketing']), granted: z.boolean() }));
  run('INSERT INTO consents (patient_id,type,granted,updated_at,updated_by) VALUES (?,?,?,?,?) ON CONFLICT(patient_id,type) DO UPDATE SET granted=excluded.granted, updated_at=excluded.updated_at, updated_by=excluded.updated_by', id, b.type, b.granted, now(), 'patient (self)');
  audit(c.actor(), 'consent.update', 'patient', id, 'ok', `${b.type}=${b.granted}`); return { ok: true };
});

// ---------- Universal Hospital Search (permission-aware) ----------
GET('/api/search', 'search:use', (c) => {
  const q = (c.query.q || '').trim(); if (q.length < 2) return { groups: [] };
  const L = like(q), role = c.user!.role, groups: { type: string; items: { id: number; title: string; sub?: string; route: string }[] }[] = [];
  const add = (type: string, items: any[]) => items.length && groups.push({ type, items });
  if (can(role, 'patients:read')) add('Patients', all("SELECT id, first_name||' '||last_name title, mrn||' · '||status sub FROM patients WHERE first_name||' '||last_name LIKE ? ESCAPE '\\' OR mrn LIKE ? ESCAPE '\\' LIMIT 6", L, L).map((r: any) => ({ ...r, route: `patient/${r.id}` })));
  if (can(role, 'appt:read')) add('Appointments', all("SELECT a.id, p.first_name||' '||p.last_name title, a.department||' · '||substr(a.starts_at,1,16) sub FROM appointments a JOIN patients p ON p.id=a.patient_id WHERE (p.first_name||' '||p.last_name LIKE ? ESCAPE '\\' OR a.department LIKE ? ESCAPE '\\') AND a.starts_at>=? ORDER BY a.starts_at LIMIT 5", L, L, now()).map((r: any) => ({ ...r, route: 'appointments' })));
  if (can(role, 'lab:read')) add('Lab orders', all("SELECT l.id, l.test_name||' · '||l.barcode title, p.first_name||' '||p.last_name||' · '||l.status sub FROM lab_orders l JOIN patients p ON p.id=l.patient_id WHERE l.barcode LIKE ? ESCAPE '\\' OR l.test_name LIKE ? ESCAPE '\\' ORDER BY l.ordered_at DESC LIMIT 5", L, L).map((r: any) => ({ ...r, route: 'lab' })));
  if (can(role, 'rad:read')) add('Imaging', all("SELECT i.id, i.modality||' '||i.body_part title, i.accession||' · '||i.status sub FROM imaging_orders i WHERE i.accession LIKE ? ESCAPE '\\' OR i.body_part LIKE ? ESCAPE '\\' LIMIT 5", L, L).map((r: any) => ({ ...r, route: 'radiology' })));
  if (can(role, 'pharm:read')) add('Pharmacy', all("SELECT id, name title, 'stock '||stock||' · exp '||expiry_date sub FROM drugs WHERE name LIKE ? ESCAPE '\\' OR generic LIKE ? ESCAPE '\\' LIMIT 5", L, L).map((r: any) => ({ ...r, route: 'pharmacy' })));
  if (can(role, 'beds:read')) add('Wards & beds', all("SELECT id, name title, 'Floor '||floor sub FROM wards WHERE name LIKE ? ESCAPE '\\' LIMIT 4", L).map((r: any) => ({ ...r, route: 'beds' })));
  if (can(role, 'hr:read')) add('Staff', all("SELECT id, name title, role||' · '||department sub FROM staff WHERE name LIKE ? ESCAPE '\\' OR department LIKE ? ESCAPE '\\' LIMIT 5", L, L).map((r: any) => ({ ...r, route: 'workforce' })));
  if (can(role, 'fin:read')) add('Invoices', all("SELECT i.id, i.number title, p.first_name||' '||p.last_name||' · '||i.status sub FROM invoices i JOIN patients p ON p.id=i.patient_id WHERE i.number LIKE ? ESCAPE '\\' LIMIT 4", L).map((r: any) => ({ ...r, route: 'finance' })));
  audit(c.actor(), 'search.query', null, null, 'ok', `len=${q.length}`);
  return { groups };
});
void fullName;
