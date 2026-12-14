import { z } from 'zod';
import { GET, POST, PATCH, HttpError } from '../http.ts';
import { all, get, run, insert, update, now, tx } from '../db.ts';
import { audit } from '../audit.ts';
import { can } from '../rbac.ts';
import { int, patientOr404, minutesSince, currentAdmission, fullName } from '../lib.ts';
import { news2, ageFrom, mrnFor } from '../knowledge.ts';

export const ED_TARGET_MIN: Record<number, number> = { 1: 0, 2: 10, 3: 30, 4: 60, 5: 120 };

// ======================= Emergency department =======================
GET('/api/ed/board', 'ed:read', () => {
  const visits = all(`SELECT v.*, p.first_name, p.last_name, p.mrn, p.dob, p.sex, r.name room_name FROM ed_visits v JOIN patients p ON p.id=v.patient_id LEFT JOIN ed_rooms r ON r.id=v.room_id
    WHERE v.status NOT IN ('discharged','admitted') ORDER BY COALESCE(v.esi,3), v.arrived_at`).map((v: any) => {
    const vit = get('SELECT * FROM vitals WHERE patient_id=? ORDER BY recorded_at DESC LIMIT 1', v.patient_id), wait = minutesSince(v.arrived_at), target = ED_TARGET_MIN[v.esi ?? 3];
    const waitingForDoc = ['waiting', 'triaged'].includes(v.status);
    return { ...v, age: ageFrom(v.dob), wait_min: wait, target_min: target, breached: waitingForDoc && wait > target, news2: vit ? news2(vit) : null };
  });
  const rooms = all('SELECT * FROM ed_rooms ORDER BY id'), amb = all("SELECT * FROM ambulances ORDER BY CASE status WHEN 'en_route' THEN 0 ELSE 1 END, eta_min");
  const today = all("SELECT * FROM ed_visits WHERE arrived_at >= ?", new Date(Date.now() - 86_400_000).toISOString());
  const dtd = today.filter((v: any) => v.seen_at).map((v: any) => (new Date(v.seen_at).getTime() - new Date(v.arrived_at).getTime()) / 60000);
  return {
    visits, rooms, ambulances: amb,
    stats: { active: visits.length, waiting: visits.filter((v: any) => v.status === 'waiting').length, in_treatment: visits.filter((v: any) => v.status === 'in_treatment').length, awaiting_admission: visits.filter((v: any) => v.status === 'awaiting_admission').length, breaches: visits.filter((v: any) => v.breached).length, last24h: today.length, door_to_doctor_median: dtd.length ? Math.round(dtd.sort((a, b) => a - b)[Math.floor(dtd.length / 2)]) : null, rooms_free: rooms.filter((r: any) => !r.visit_id).length },
    doctors: all("SELECT name FROM staff WHERE role='Doctor' AND department IN ('Emergency','Internal Medicine','Surgery','Intensive Care') ORDER BY name").map((d: any) => d.name),
  };
});

const triageSchema = z.object({ esi: z.number().int().min(1).max(5), complaint: z.string().trim().min(3).max(200).optional() });
POST('/api/ed/visits', 'ed:write', (c) => {
  const b = c.parse(z.object({
    patient_id: z.number().int().optional(), first_name: z.string().trim().max(60).optional(), last_name: z.string().trim().max(60).optional(), dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), sex: z.enum(['F', 'M', 'X']).optional(),
    complaint: z.string().trim().min(3).max(200), arrival_mode: z.enum(['walk-in', 'ambulance']).default('walk-in'), esi: z.number().int().min(1).max(5).optional(),
  }));
  const id = tx(() => {
    let pid = b.patient_id;
    if (pid) { const p = patientOr404(pid); if (get("SELECT 1 FROM ed_visits WHERE patient_id=? AND status NOT IN ('discharged','admitted')", pid)) throw new HttpError(409, 'already_in_ed', 'Patient already has an active ED visit'); run('UPDATE patients SET status=? WHERE id=? AND status<>?', 'ed', p.id, 'admitted'); }
    else {
      if (!b.first_name || !b.last_name || !b.dob || !b.sex) throw new HttpError(422, 'validation_failed', 'Provide patient_id or first_name, last_name, dob and sex');
      const n = (get<{ n: number }>('SELECT COALESCE(MAX(id),0)+1 n FROM patients')!).n;
      pid = insert('patients', { mrn: mrnFor(n + 1000), first_name: b.first_name, last_name: b.last_name, dob: b.dob, sex: b.sex, status: 'ed', created_at: now() });
    }
    return insert('ed_visits', { patient_id: pid, arrived_at: now(), arrival_mode: b.arrival_mode, complaint: b.complaint, esi: b.esi ?? null, status: b.esi ? 'triaged' : 'waiting', triaged_at: b.esi ? now() : null });
  });
  audit(c.actor(), 'ed.register', 'ed_visit', id); return { id };
});
POST('/api/ed/visits/:id/triage', 'ed:write', (c) => {
  const v = get('SELECT * FROM ed_visits WHERE id=?', int(c.params.id)); if (!v) throw new HttpError(404, 'not_found');
  const b = c.parse(triageSchema);
  update('ed_visits', v.id, { esi: b.esi, complaint: b.complaint ?? v.complaint, status: v.status === 'waiting' ? 'triaged' : v.status, triaged_at: v.triaged_at ?? now() });
  audit(c.actor(), 'ed.triage', 'ed_visit', v.id, 'ok', `esi=${b.esi}`);
  return { ok: true, target_min: ED_TARGET_MIN[b.esi], suggestion: b.esi <= 2 ? 'Immediate clinician notification and resus/acute room allocation recommended' : undefined };
});
PATCH('/api/ed/visits/:id/assign', 'ed:write', (c) => {
  const v = get('SELECT * FROM ed_visits WHERE id=?', int(c.params.id)); if (!v) throw new HttpError(404, 'not_found');
  const b = c.parse(z.object({ room_id: z.number().int().optional(), doctor: z.string().max(80).optional() }));
  tx(() => {
    if (b.room_id) {
      const r = get('SELECT * FROM ed_rooms WHERE id=?', b.room_id); if (!r) throw new HttpError(404, 'room_not_found');
      if (r.visit_id && r.visit_id !== v.id) throw new HttpError(409, 'room_occupied');
      if (v.room_id && v.room_id !== b.room_id) run('UPDATE ed_rooms SET visit_id=NULL WHERE id=?', v.room_id);
      run('UPDATE ed_rooms SET visit_id=? WHERE id=?', v.id, b.room_id);
    }
    update('ed_visits', v.id, { room_id: b.room_id ?? v.room_id, doctor: b.doctor ?? v.doctor, status: 'in_treatment', seen_at: v.seen_at ?? (b.doctor || v.doctor ? now() : null) });
  });
  audit(c.actor(), 'ed.assign', 'ed_visit', v.id); return { ok: true };
});
POST('/api/ed/visits/:id/disposition', 'ed:write', (c) => {
  const v = get('SELECT * FROM ed_visits WHERE id=?', int(c.params.id)); if (!v) throw new HttpError(404, 'not_found');
  const b = c.parse(z.object({ type: z.enum(['discharge', 'admit']) }));
  tx(() => {
    if (v.room_id) { run('UPDATE ed_rooms SET visit_id=NULL WHERE id=?', v.room_id); }
    if (b.type === 'discharge') { update('ed_visits', v.id, { status: 'discharged', closed_at: now(), room_id: null }); run('UPDATE patients SET status=? WHERE id=?', 'outpatient', v.patient_id); }
    else update('ed_visits', v.id, { status: 'awaiting_admission', room_id: null });
  });
  audit(c.actor(), `ed.${b.type}`, 'ed_visit', v.id); return { ok: true };
});
POST('/api/ed/visits/:id/escalate', 'ed:write', (c) => {
  const v = get('SELECT * FROM ed_visits WHERE id=?', int(c.params.id)); if (!v) throw new HttpError(404, 'not_found');
  const b = c.parse(z.object({ note: z.string().trim().min(3).max(300) }));
  update('ed_visits', v.id, { escalated: 1, escalation_note: b.note });
  insert('tasks', { patient_id: v.patient_id, text: `ED ESCALATION: ${b.note}`, due_at: now(), priority: 'high', created_by: c.user!.name });
  audit(c.actor(), 'ed.escalate', 'ed_visit', v.id); return { ok: true };
});
POST('/api/ed/ambulances', 'ed:write', (c) => {
  const b = c.parse(z.object({ callsign: z.string().trim().min(3).max(20), eta_min: z.number().int().min(0).max(120), summary: z.string().trim().min(3).max(200), esi_est: z.number().int().min(1).max(5) }));
  const id = insert('ambulances', { ...b, status: 'en_route', updated_at: now() }); audit(c.actor(), 'ambulance.add', 'ambulance', id); return { id };
});
PATCH('/api/ed/ambulances/:id', 'ed:write', (c) => {
  const a = get('SELECT * FROM ambulances WHERE id=?', int(c.params.id)); if (!a) throw new HttpError(404, 'not_found');
  const b = c.parse(z.object({ eta_min: z.number().int().min(0).max(120) })); update('ambulances', a.id, { eta_min: b.eta_min, updated_at: now() }); return { ok: true };
});
POST('/api/ed/ambulances/:id/arrive', 'ed:write', (c) => {
  const a = get('SELECT * FROM ambulances WHERE id=?', int(c.params.id)); if (!a || a.status !== 'en_route') throw new HttpError(409, 'not_en_route');
  const vid = tx(() => {
    const n = (get<{ n: number }>('SELECT COALESCE(MAX(id),0)+1 n FROM patients')!).n;
    const pid = insert('patients', { mrn: mrnFor(n + 1000), first_name: 'Unidentified', last_name: `${a.callsign}-${n}`, dob: '1970-01-01', sex: 'X', status: 'ed', created_at: now() });
    const v = insert('ed_visits', { patient_id: pid, arrived_at: now(), arrival_mode: 'ambulance', complaint: a.summary, esi: a.esi_est, status: 'triaged', triaged_at: now() });
    update('ambulances', a.id, { status: 'arrived', visit_id: v, eta_min: 0, updated_at: now() }); return v;
  });
  audit(c.actor(), 'ambulance.arrive', 'ed_visit', vid); return { visit_id: vid, note: 'Placeholder identity created — complete registration when patient is identified' };
});

// ======================= Beds & wards =======================
export function admitToBed(actor: any, bedId: number, o: { patient_id: number; reason?: string; ed_visit_id?: number; attending?: string; needs_isolation?: boolean }) {
  return tx(() => {
    const bed = get('SELECT b.*, w.department, w.name ward FROM beds b JOIN wards w ON w.id=b.ward_id WHERE b.id=?', bedId); if (!bed) throw new HttpError(404, 'bed_not_found');
    if (!['available', 'reserved'].includes(bed.status)) throw new HttpError(409, 'bed_unavailable', `Bed is ${bed.status}`);
    const p = patientOr404(o.patient_id);
    if (get("SELECT 1 FROM admissions WHERE patient_id=? AND status<>'discharged'", p.id)) throw new HttpError(409, 'already_admitted', 'Patient already has an active admission');
    if (o.needs_isolation && !bed.isolation) throw new HttpError(409, 'isolation_mismatch', 'Patient requires an isolation-capable bed');
    const ev = o.ed_visit_id ? get('SELECT * FROM ed_visits WHERE id=?', o.ed_visit_id) : null;
    const aid = insert('admissions', { patient_id: p.id, ward_id: bed.ward_id, bed_id: bedId, admitted_at: now(), reason: o.reason || ev?.complaint || 'Admission', source: ev ? 'ed' : 'direct', attending: o.attending || null, department: bed.department, status: 'active', expected_discharge: new Date(Date.now() + 3 * 86400000).toISOString() });
    run('UPDATE beds SET status=?, patient_id=?, status_since=? WHERE id=?', 'occupied', p.id, now(), bedId);
    run('UPDATE patients SET status=? WHERE id=?', 'admitted', p.id);
    if (ev) { if (ev.room_id) run('UPDATE ed_rooms SET visit_id=NULL WHERE id=?', ev.room_id); update('ed_visits', ev.id, { status: 'admitted', closed_at: now(), room_id: null }); }
    audit(actor, 'bed.assign', 'patient', p.id, 'ok', `bed=${bedId};admission=${aid}`);
    return aid;
  });
}

GET('/api/beds', 'beds:read', (c) => {
  const showPatients = can(c.user!.role, 'patients:read');
  const wards = all('SELECT * FROM wards ORDER BY floor, id').map((w: any) => {
    const beds = all(`SELECT b.*, p.first_name, p.last_name, p.mrn, p.dob, a.id admission_id, a.reason, a.admitted_at, a.status adm_status, a.expected_discharge FROM beds b LEFT JOIN patients p ON p.id=b.patient_id LEFT JOIN admissions a ON a.patient_id=p.id AND a.status<>'discharged' WHERE b.ward_id=? ORDER BY b.id`, w.id).map((b: any) => {
      const vit = b.patient_id ? get('SELECT * FROM vitals WHERE patient_id=? ORDER BY recorded_at DESC LIMIT 1', b.patient_id) : null;
      return { id: b.id, label: b.label, status: b.status, isolation: !!b.isolation, status_since: b.status_since, cleaning_min: b.status === 'cleaning' ? minutesSince(b.status_since) : undefined,
        patient: b.patient_id && showPatients ? { id: b.patient_id, name: `${b.first_name} ${b.last_name}`, mrn: b.mrn, age: ageFrom(b.dob), reason: b.reason, los_h: Math.round(minutesSince(b.admitted_at) / 60), pending_discharge: b.adm_status === 'pending_discharge', news2: vit ? news2(vit).score : null, admission_id: b.admission_id } : b.patient_id ? { id: 0, name: 'Occupied', mrn: '', age: 0, reason: '', los_h: 0, pending_discharge: false, news2: null, admission_id: 0 } : null };
    });
    const usable = beds.filter((b: any) => b.status !== 'maintenance').length, occ = beds.filter((b: any) => b.status === 'occupied').length;
    return { ...w, beds, capacity: beds.length, occupied: occ, available: beds.filter((b: any) => b.status === 'available').length, cleaning: beds.filter((b: any) => b.status === 'cleaning').length, occupancy_pct: usable ? Math.round((occ / usable) * 100) : 0 };
  });
  const awaiting = showPatients ? all(`SELECT v.id visit_id, v.patient_id, v.complaint, v.esi, v.arrived_at, p.first_name||' '||p.last_name name FROM ed_visits v JOIN patients p ON p.id=v.patient_id WHERE v.status='awaiting_admission'`) : [];
  return { wards, awaiting, unassigned: showPatients ? all("SELECT id, first_name||' '||last_name name, mrn FROM patients WHERE status IN ('outpatient','ed') ORDER BY last_name LIMIT 150") : [] };
});
POST('/api/beds/:id/assign', 'beds:write', (c) => {
  const b = c.parse(z.object({ patient_id: z.number().int(), reason: z.string().max(200).optional(), ed_visit_id: z.number().int().optional(), attending: z.string().max(80).optional(), needs_isolation: z.boolean().optional() }));
  return { admission_id: admitToBed(c.actor(), int(c.params.id), b) };
});
POST('/api/beds/:id/status', 'beds:write', (c) => {
  const bed = get('SELECT * FROM beds WHERE id=?', int(c.params.id)); if (!bed) throw new HttpError(404, 'not_found');
  const b = c.parse(z.object({ status: z.enum(['available', 'cleaning', 'maintenance', 'reserved']) }));
  if (bed.status === 'occupied') throw new HttpError(409, 'bed_occupied', 'Discharge or transfer the patient first');
  update('beds', bed.id, { status: b.status, status_since: now() }); audit(c.actor(), 'bed.status', 'bed', bed.id, 'ok', b.status); return { ok: true };
});
POST('/api/beds/:id/transfer', 'beds:write', (c) => {
  const from = get('SELECT * FROM beds WHERE id=?', int(c.params.id)); if (!from || !from.patient_id) throw new HttpError(409, 'no_patient', 'Bed has no patient');
  const b = c.parse(z.object({ to_bed_id: z.number().int(), reason: z.string().trim().min(3).max(200), needs_isolation: z.boolean().optional() }));
  tx(() => {
    const to = get('SELECT b.*, w.department FROM beds b JOIN wards w ON w.id=b.ward_id WHERE b.id=?', b.to_bed_id); if (!to) throw new HttpError(404, 'target_not_found');
    if (to.status !== 'available') throw new HttpError(409, 'bed_unavailable', `Target bed is ${to.status}`);
    if (b.needs_isolation && !to.isolation) throw new HttpError(409, 'isolation_mismatch');
    run('UPDATE beds SET status=?, patient_id=NULL, status_since=? WHERE id=?', 'cleaning', now(), from.id);
    run('UPDATE beds SET status=?, patient_id=?, status_since=? WHERE id=?', 'occupied', from.patient_id, now(), to.id);
    run("UPDATE admissions SET bed_id=?, ward_id=?, department=? WHERE patient_id=? AND status<>'discharged'", to.id, to.ward_id, to.department, from.patient_id);
    insert('transfers', { patient_id: from.patient_id, from_bed: from.id, to_bed: to.id, at: now(), by_user: c.user!.name, reason: b.reason });
  });
  audit(c.actor(), 'bed.transfer', 'patient', from.patient_id, 'ok', `from=${from.id};to=${b.to_bed_id}`); return { ok: true };
});

// ======================= Smart Discharge Orchestrator =======================
const STEPS = ['clinical_clearance', 'med_reconciliation', 'billing_clearance', 'documentation', 'follow_up'] as const;
function dischargeView(a: any) {
  const plan = get('SELECT * FROM discharge_plans WHERE admission_id=?', a.id) || {};
  const pendingRx = get<any>("SELECT COUNT(*) n FROM prescriptions WHERE patient_id=? AND status IN ('pending','verified') AND reconciled=0", a.patient_id).n;
  const signedNote = get('SELECT 1 FROM notes WHERE patient_id=? AND kind=? AND signed=1 AND created_at>=?', a.patient_id, 'discharge', a.admitted_at);
  const bal = get<any>("SELECT COALESCE(SUM(total-paid),0) b FROM invoices WHERE patient_id=? AND status<>'void'", a.patient_id).b;
  const appt = get('SELECT starts_at FROM appointments WHERE patient_id=? AND starts_at>? AND status=? ORDER BY starts_at LIMIT 1', a.patient_id, now(), 'scheduled');
  const steps = STEPS.map((k) => ({ key: k, done: !!plan[k], blocker: k === 'med_reconciliation' && pendingRx ? `${pendingRx} unreconciled prescription(s)` : k === 'billing_clearance' && bal > 0 ? `Outstanding balance ${bal.toFixed(2)} (insurer/payment plan can clear)` : k === 'documentation' && !signedNote ? 'No signed discharge note' : k === 'follow_up' && !appt ? 'No follow-up appointment booked' : null }));
  return { admission_id: a.id, patient_id: a.patient_id, name: a.name, mrn: a.mrn, ward: a.ward, bed: a.bed, reason: a.reason, status: a.status, expected_discharge: a.expected_discharge, los_days: Math.round(minutesSince(a.admitted_at) / 144) / 10, steps, progress: steps.filter((s) => s.done).length, follow_up_date: plan.follow_up_date ?? appt?.starts_at ?? null };
}
const DISCHARGE_PERMS = ['discharge:rw', 'fin:pay'] as const;
GET('/api/discharge', [...DISCHARGE_PERMS] as any, () => ({
  items: all(`SELECT a.*, p.first_name||' '||p.last_name name, p.mrn, w.name ward, b.label bed FROM admissions a JOIN patients p ON p.id=a.patient_id LEFT JOIN wards w ON w.id=a.ward_id LEFT JOIN beds b ON b.id=a.bed_id
    WHERE a.status='pending_discharge' OR (a.status='active' AND a.expected_discharge < ?) ORDER BY a.status DESC, a.expected_discharge`, new Date(Date.now() + 24 * 3600_000).toISOString()).map(dischargeView),
}));
POST('/api/discharge/:id/start', 'discharge:rw', (c) => {
  const a = get('SELECT * FROM admissions WHERE id=?', int(c.params.id)); if (!a || a.status === 'discharged') throw new HttpError(404, 'not_found');
  update('admissions', a.id, { status: 'pending_discharge' }); run('INSERT OR IGNORE INTO discharge_plans (admission_id, updated_by, updated_at) VALUES (?,?,?)', a.id, c.user!.name, now());
  audit(c.actor(), 'discharge.start', 'patient', a.patient_id); return { ok: true };
});
const STEP_PERM: Record<string, string[]> = { clinical_clearance: ['emr:sign'], med_reconciliation: ['pharm:verify', 'emr:sign'], billing_clearance: ['fin:pay', 'fin:bill', 'beds:write'], documentation: ['emr:write'], follow_up: ['appt:write'] };
PATCH('/api/discharge/:id/step', [...DISCHARGE_PERMS] as any, (c) => {
  const a = get('SELECT * FROM admissions WHERE id=?', int(c.params.id)); if (!a || a.status === 'discharged') throw new HttpError(404, 'not_found');
  const b = c.parse(z.object({ step: z.enum(STEPS), done: z.boolean(), follow_up_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }));
  if (!STEP_PERM[b.step].some((p) => can(c.user!.role, p as any))) { audit(c.actor(), 'authz.denied', 'discharge', b.step, 'denied'); throw new HttpError(403, 'forbidden', `Your role cannot sign off "${b.step}"`); }
  tx(() => {
    run('INSERT OR IGNORE INTO discharge_plans (admission_id) VALUES (?)', a.id);
    if (b.done) {
      const v = dischargeView({ ...a, name: '', mrn: '' }).steps.find((s) => s.key === b.step)!;
      if (b.step === 'follow_up') {
        if (!v.blocker) {} else if (b.follow_up_date) {
          const doc = get<any>("SELECT id, department FROM staff WHERE role='Doctor' AND department IN (?,'Outpatient') ORDER BY department=? DESC LIMIT 1", a.department, a.department)
            ?? get<any>("SELECT id, department FROM staff WHERE role='Doctor' LIMIT 1");
          if (!doc) throw new HttpError(409, 'no_doctor_available', 'No doctor available to book follow-up');
          insert('appointments', { patient_id: a.patient_id, staff_id: doc.id, department: doc.department, starts_at: `${b.follow_up_date}T10:00:00.000Z`, status: 'scheduled', reason: 'Post-discharge follow-up', created_at: now() });
        } else throw new HttpError(409, 'blocked', v.blocker);
      } else if (b.step === 'med_reconciliation') run("UPDATE prescriptions SET reconciled=1 WHERE patient_id=? AND status<>'cancelled'", a.patient_id);
      else if (b.step === 'documentation' && v.blocker) throw new HttpError(409, 'blocked', v.blocker + ' — sign a discharge note in the EMR first');
      else if (b.step === 'billing_clearance' && v.blocker && !can(c.user!.role, 'fin:pay') && !can(c.user!.role, 'fin:bill')) throw new HttpError(409, 'blocked', v.blocker);
    }
    run(`UPDATE discharge_plans SET ${b.step}=?, updated_by=?, updated_at=?, follow_up_date=COALESCE(?, follow_up_date) WHERE admission_id=?`, b.done ? 1 : 0, c.user!.name, now(), b.follow_up_date ?? null, a.id);
    if (a.status === 'active') update('admissions', a.id, { status: 'pending_discharge' });
  });
  audit(c.actor(), 'discharge.step', 'patient', a.patient_id, 'ok', `${b.step}=${b.done}`); return { ok: true };
});
POST('/api/discharge/:id/complete', 'discharge:rw', (c) => {
  const a = get('SELECT * FROM admissions WHERE id=?', int(c.params.id)); if (!a || a.status === 'discharged') throw new HttpError(404, 'not_found');
  const plan = get('SELECT * FROM discharge_plans WHERE admission_id=?', a.id) || {};
  const missing = STEPS.filter((s) => !plan[s]);
  if (missing.length) throw new HttpError(409, 'discharge_incomplete', `Outstanding steps: ${missing.join(', ')}`);
  tx(() => {
    update('admissions', a.id, { status: 'discharged', discharged_at: now() });
    if (a.bed_id) run('UPDATE beds SET status=?, patient_id=NULL, status_since=? WHERE id=?', 'cleaning', now(), a.bed_id);
    run('UPDATE patients SET status=? WHERE id=?', 'outpatient', a.patient_id);
    insert('tasks', { patient_id: a.patient_id, text: 'Post-discharge call within 48h', due_at: new Date(Date.now() + 2 * 86400000).toISOString(), priority: 'normal', created_by: 'Discharge orchestrator' });
  });
  audit(c.actor(), 'discharge.complete', 'patient', a.patient_id); return { ok: true, bed_status: 'cleaning' };
});

// ======================= Clinical handover & tasks =======================
function liveHandover(wardId: number) {
  const ward = get('SELECT * FROM wards WHERE id=?', wardId); if (!ward) throw new HttpError(404, 'ward_not_found');
  const patients = all(`SELECT a.id admission_id, a.reason, a.status, a.admitted_at, p.id patient_id, p.first_name, p.last_name, p.mrn, p.dob, b.label bed, b.isolation FROM admissions a JOIN patients p ON p.id=a.patient_id JOIN beds b ON b.id=a.bed_id WHERE a.ward_id=? AND a.status<>'discharged' ORDER BY b.id`, wardId).map((p: any) => {
    const vit = get('SELECT * FROM vitals WHERE patient_id=? ORDER BY recorded_at DESC LIMIT 1', p.patient_id), n = vit ? news2(vit) : null;
    const pendingLabs = all("SELECT test_name, priority, status FROM lab_orders WHERE patient_id=? AND status NOT IN ('verified')", p.patient_id);
    const criticals = all("SELECT test_name, value, unit FROM lab_orders WHERE patient_id=? AND flag IN ('LL','HH') AND critical_ack_at IS NULL AND value IS NOT NULL", p.patient_id);
    const tasks = all('SELECT id, text, due_at, priority FROM tasks WHERE patient_id=? AND done=0 ORDER BY due_at', p.patient_id);
    const allergies = all('SELECT substance, severity FROM allergies WHERE patient_id=?', p.patient_id);
    const status = (n?.level === 'high' || criticals.length) ? 'unwell' : n?.level === 'medium' ? 'watch' : 'stable';
    return { patient_id: p.patient_id, name: `${p.first_name} ${p.last_name}`, mrn: p.mrn, age: ageFrom(p.dob), bed: p.bed, isolation: !!p.isolation, reason: p.reason, status, news2: n?.score ?? null, hours_since_obs: vit ? Math.round(minutesSince(vit.recorded_at) / 6) / 10 : null, pending_labs: pendingLabs, criticals, tasks, allergies, pending_discharge: p.status === 'pending_discharge', escalate: status !== 'stable' };
  });
  return { ward, patients, escalations: patients.filter((p: any) => p.escalate).length, overdue_tasks: patients.reduce((s: number, p: any) => s + p.tasks.filter((t: any) => t.due_at && t.due_at < now()).length, 0) };
}
GET('/api/handover', 'handover:rw', (c) => {
  const wid = int(c.query.ward_id, 'ward_id'); audit(c.actor(), 'handover.view', 'ward', wid);
  return { live: liveHandover(wid), history: all('SELECT id, author, shift, created_at, summary, acknowledged_by FROM handovers WHERE ward_id=? ORDER BY created_at DESC LIMIT 8', wid), wards: all('SELECT id, name FROM wards ORDER BY floor, id') };
});
POST('/api/handover', 'handover:rw', (c) => {
  const b = c.parse(z.object({ ward_id: z.number().int(), shift: z.enum(['Day → Evening', 'Evening → Night', 'Night → Day']), summary: z.string().trim().min(3).max(1000), notes: z.record(z.string().max(300)).default({}) }));
  const live = liveHandover(b.ward_id);
  const id = insert('handovers', { ward_id: b.ward_id, author: c.user!.name, shift: b.shift, created_at: now(), summary: b.summary, payload: JSON.stringify(live.patients.map((p: any) => ({ patient_id: p.patient_id, status: p.status, news2: p.news2, concern: b.notes[String(p.patient_id)] || '', tasks: p.tasks.length }))) });
  audit(c.actor(), 'handover.create', 'ward', b.ward_id, 'ok', `handover=${id}`); return { id };
});
POST('/api/handover/:id/acknowledge', 'handover:rw', (c) => {
  const id = int(c.params.id); if (!get('SELECT 1 FROM handovers WHERE id=?', id)) throw new HttpError(404, 'not_found');
  update('handovers', id, { acknowledged_by: c.user!.name }); audit(c.actor(), 'handover.ack', 'handover', id); return { ok: true };
});
GET('/api/tasks', 'handover:rw', (c) => ({ tasks: all("SELECT t.*, p.first_name||' '||p.last_name patient FROM tasks t LEFT JOIN patients p ON p.id=t.patient_id WHERE t.done=0 AND (?=0 OR t.ward_id=?) ORDER BY t.priority='high' DESC, t.due_at LIMIT 100", Number(c.query.ward_id || 0), Number(c.query.ward_id || 0)) }));
POST('/api/tasks', 'handover:rw', (c) => {
  const b = c.parse(z.object({ patient_id: z.number().int().optional(), text: z.string().trim().min(3).max(300), due_at: z.string().optional(), priority: z.enum(['normal', 'high']).default('normal') }));
  const adm = b.patient_id ? currentAdmission(b.patient_id) : null;
  return { id: insert('tasks', { ...b, ward_id: adm?.ward_id ?? null, created_by: c.user!.name }) };
});
POST('/api/tasks/:id/done', 'handover:rw', (c) => {
  const id = int(c.params.id); if (!get('SELECT 1 FROM tasks WHERE id=?', id)) throw new HttpError(404, 'not_found');
  update('tasks', id, { done: 1 }); audit(c.actor(), 'task.done', 'task', id); return { ok: true };
});

// ======================= Live Patient Queue & Movement =======================
GET('/api/queue', ['appt:read', 'ed:read', 'patients:read', 'dashboard:view'] as any, (c) => {
  const today = now().slice(0, 10);
  const dept = (c.query.department || '').trim();
  const stageFilter = (c.query.stage || '').trim();
  const items: { id: string; patient_id: number; patient: string; mrn: string; stage: string; department: string; detail: string; status: string; wait_min: number; route: string }[] = [];

  for (const e of all(`SELECT v.id, v.patient_id, v.status, v.complaint, v.arrived_at, v.esi, p.first_name||' '||p.last_name patient, p.mrn
      FROM ed_visits v JOIN patients p ON p.id=v.patient_id WHERE v.status NOT IN ('discharged','admitted')`)) {
    const stage = ['waiting', 'triaged'].includes(e.status) ? 'triage' : e.status === 'in_treatment' ? 'consultation' : 'billing';
    items.push({ id: `ed-${e.id}`, patient_id: e.patient_id, patient: e.patient, mrn: e.mrn, stage, department: 'Emergency', detail: `${e.complaint}${e.esi ? ` · ESI ${e.esi}` : ''}`, status: e.status, wait_min: minutesSince(e.arrived_at), route: 'emergency' });
  }
  for (const a of all(`SELECT a.id, a.patient_id, a.department, a.starts_at, a.status, a.reason, s.name doctor, p.first_name||' '||p.last_name patient, p.mrn
      FROM appointments a JOIN patients p ON p.id=a.patient_id JOIN staff s ON s.id=a.staff_id
      WHERE substr(a.starts_at,1,10)=? AND a.status IN ('scheduled','checked_in')`, today)) {
    const stage = a.status === 'checked_in' ? 'consultation' : 'waiting';
    items.push({ id: `appt-${a.id}`, patient_id: a.patient_id, patient: a.patient, mrn: a.mrn, stage, department: a.department, detail: `${a.reason} · ${a.doctor}`, status: a.status, wait_min: Math.max(0, minutesSince(a.starts_at)), route: 'appointments' });
  }
  for (const l of all(`SELECT l.id, l.patient_id, l.test_name, l.priority, l.status, l.ordered_at, p.first_name||' '||p.last_name patient, p.mrn
      FROM lab_orders l JOIN patients p ON p.id=l.patient_id WHERE l.status IN ('ordered','collected','received','analysed') ORDER BY l.ordered_at DESC LIMIT 30`)) {
    items.push({ id: `lab-${l.id}`, patient_id: l.patient_id, patient: l.patient, mrn: l.mrn, stage: 'diagnostics', department: 'Laboratory', detail: `${l.test_name} (${l.priority})`, status: l.status, wait_min: minutesSince(l.ordered_at), route: 'lab' });
  }
  for (const im of all(`SELECT i.id, i.patient_id, i.modality, i.body_part, i.status, i.requested_at, p.first_name||' '||p.last_name patient, p.mrn
      FROM imaging_orders i JOIN patients p ON p.id=i.patient_id WHERE i.status IN ('requested','scheduled','in_progress') ORDER BY i.requested_at DESC LIMIT 20`)) {
    items.push({ id: `rad-${im.id}`, patient_id: im.patient_id, patient: im.patient, mrn: im.mrn, stage: 'diagnostics', department: 'Radiology', detail: `${im.modality} ${im.body_part}`, status: im.status, wait_min: minutesSince(im.requested_at), route: 'radiology' });
  }
  for (const rx of all(`SELECT rx.id, rx.patient_id, d.name drug, rx.dose, rx.status, rx.created_at, p.first_name||' '||p.last_name patient, p.mrn
      FROM prescriptions rx JOIN drugs d ON d.id=rx.drug_id JOIN patients p ON p.id=rx.patient_id WHERE rx.status IN ('pending','verified') ORDER BY rx.created_at DESC LIMIT 25`)) {
    items.push({ id: `rx-${rx.id}`, patient_id: rx.patient_id, patient: rx.patient, mrn: rx.mrn, stage: 'pharmacy', department: 'Pharmacy', detail: `${rx.drug} ${rx.dose}`, status: rx.status, wait_min: minutesSince(rx.created_at), route: 'pharmacy' });
  }
  for (const inv of all(`SELECT i.id, i.patient_id, i.number, i.department, i.total, i.paid, i.status, i.issued_at, p.first_name||' '||p.last_name patient, p.mrn
      FROM invoices i JOIN patients p ON p.id=i.patient_id WHERE i.status IN ('issued','partial','overdue') ORDER BY i.issued_at DESC LIMIT 25`)) {
    items.push({ id: `inv-${inv.id}`, patient_id: inv.patient_id, patient: inv.patient, mrn: inv.mrn, stage: 'billing', department: inv.department || 'Billing', detail: `${inv.number} · Bal ${(inv.total - inv.paid).toFixed(2)}`, status: inv.status, wait_min: minutesSince(inv.issued_at), route: 'finance' });
  }

  const filtered = items.filter((x) => (!dept || x.department === dept) && (!stageFilter || x.stage === stageFilter));
  const stages = [
    { id: 'waiting', label: 'Checked-In / Waiting', count: items.filter((x) => x.stage === 'waiting').length },
    { id: 'triage', label: 'Triage / ED Queue', count: items.filter((x) => x.stage === 'triage').length },
    { id: 'consultation', label: 'Consultation / Active', count: items.filter((x) => x.stage === 'consultation').length },
    { id: 'diagnostics', label: 'Lab & Radiology', count: items.filter((x) => x.stage === 'diagnostics').length },
    { id: 'pharmacy', label: 'Pharmacy Dispense', count: items.filter((x) => x.stage === 'pharmacy').length },
    { id: 'billing', label: 'Billing & Discharge', count: items.filter((x) => x.stage === 'billing').length },
  ];
  return { stages, items: filtered.slice(0, 120), total: filtered.length, generated_at: now() };
});
void fullName; void currentAdmission;
