import { z } from 'zod';
import { GET, POST, PATCH, HttpError } from '../http.ts';
import { all, get, run, insert, update, now, tx } from '../db.ts';
import { audit } from '../audit.ts';
import { can } from '../rbac.ts';
import { int, like, patientOr404 } from '../lib.ts';
import { staffToday } from './insights.ts';

const iso = (s: string) => {
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) throw new HttpError(422, 'invalid_date', 'Invalid date/time format');
  return new Date(ms).toISOString();
};
const money = (n: number) => Math.round(n * 100) / 100;

// ======================= Finance =======================
GET('/api/finance/overview', 'fin:read', (c) => {
  audit(c.actor(), 'finance.view', 'finance', null);
  const since = new Date(Date.now() - 30 * 86400000).toISOString(), inv = all("SELECT * FROM invoices WHERE status<>'void'");
  const age = (min: number, max: number) => money(inv.filter((i: any) => i.status !== 'paid' && (Date.now() - new Date(i.due_at).getTime()) / 86400000 >= min && (Date.now() - new Date(i.due_at).getTime()) / 86400000 < max).reduce((s: number, i: any) => s + i.total - i.paid, 0));
  return {
    kpis: { billed_30d: money(inv.filter((i: any) => i.issued_at >= since).reduce((s: number, i: any) => s + i.total, 0)), collected_30d: money(get<any>('SELECT COALESCE(SUM(amount),0) a FROM payments WHERE at>=?', since).a), outstanding: money(inv.reduce((s: number, i: any) => s + i.total - i.paid, 0)), overdue: money(inv.filter((i: any) => i.status === 'overdue').reduce((s: number, i: any) => s + i.total - i.paid, 0)), expenses_30d: money(get<any>('SELECT COALESCE(SUM(amount),0) a FROM expenses WHERE date>=?', since.slice(0, 10)).a), pending_claims: get<any>("SELECT COUNT(*) n FROM claims WHERE status IN ('draft','submitted')").n },
    revenue_by_department: all('SELECT department, ROUND(SUM(total)) revenue, COUNT(*) invoices FROM invoices WHERE issued_at>=? AND status<>? GROUP BY department ORDER BY revenue DESC', since, 'void'),
    aging: [{ bucket: 'Current', amount: age(-9999, 0) }, { bucket: '1–30 d', amount: age(0, 30) }, { bucket: '31–60 d', amount: age(30, 60) }, { bucket: '60+ d', amount: age(60, 9999) }],
    claims_by_status: all('SELECT status, COUNT(*) n, ROUND(SUM(amount)) amount FROM claims GROUP BY status'), expenses_by_category: all('SELECT category, ROUND(SUM(amount)) amount FROM expenses WHERE date>=? GROUP BY category ORDER BY amount DESC', since.slice(0, 10)),
    revenue_series: all('SELECT date, revenue, expenses FROM metrics_daily ORDER BY date DESC LIMIT 60').reverse(),
  };
});
GET('/api/finance/invoices', 'fin:read', (c) => {
  const st = c.query.status || '', q = (c.query.q || '').trim();
  return { invoices: all("SELECT i.*, p.first_name||' '||p.last_name patient, p.mrn FROM invoices i JOIN patients p ON p.id=i.patient_id WHERE (?='' OR i.status=?) AND (?='' OR i.number LIKE ? ESCAPE '\\' OR p.last_name LIKE ? ESCAPE '\\') ORDER BY i.issued_at DESC LIMIT 150", st, st, q, like(q), like(q)).map((i: any) => ({ ...i, balance: money(i.total - i.paid) })) };
});
GET('/api/finance/invoices/:id', 'fin:read', (c) => {
  const i = get("SELECT i.*, p.first_name||' '||p.last_name patient, p.mrn FROM invoices i JOIN patients p ON p.id=i.patient_id WHERE i.id=?", int(c.params.id)); if (!i) throw new HttpError(404, 'not_found');
  return { invoice: i, items: all('SELECT * FROM invoice_items WHERE invoice_id=?', i.id), payments: all('SELECT * FROM payments WHERE invoice_id=? ORDER BY at', i.id), claims: all('SELECT * FROM claims WHERE invoice_id=?', i.id) };
});
POST('/api/finance/invoices', 'fin:bill', (c) => {
  const b = c.parse(z.object({ patient_id: z.number().int(), department: z.string().max(40), due_days: z.number().int().min(0).max(120).default(30), items: z.array(z.object({ description: z.string().trim().min(2).max(120), qty: z.number().int().min(1).max(1000), unit_price: z.number().min(0).max(1_000_000) })).min(1).max(40) }));
  patientOr404(b.patient_id); const total = money(b.items.reduce((s, i) => s + i.qty * i.unit_price, 0));
  const id = tx(() => { const n = (get<any>('SELECT COALESCE(MAX(id),0)+1 n FROM invoices').n); const inv = insert('invoices', { number: `INV-${new Date().getFullYear()}-${String(n + 1000).padStart(6, '0')}`, patient_id: b.patient_id, department: b.department, issued_at: now(), due_at: new Date(Date.now() + b.due_days * 86400000).toISOString(), status: 'issued', total, paid: 0 }); for (const i of b.items) insert('invoice_items', { invoice_id: inv, ...i }); return inv; });
  audit(c.actor(), 'invoice.create', 'invoice', id); return { id, total };
});
POST('/api/finance/invoices/:id/pay', 'fin:pay', (c) => {
  const i = get('SELECT * FROM invoices WHERE id=?', int(c.params.id)); if (!i || i.status === 'void') throw new HttpError(404, 'not_found');
  const b = c.parse(z.object({ amount: z.number().positive().max(10_000_000), method: z.enum(['cash', 'card', 'bank transfer', 'insurance']), ref: z.string().max(40).optional() })), bal = money(i.total - i.paid);
  if (b.amount > bal + 0.001) throw new HttpError(422, 'overpayment', `Amount exceeds outstanding balance (${bal})`);
  tx(() => { insert('payments', { invoice_id: i.id, amount: b.amount, method: b.method, ref: b.ref ?? `PAY${Date.now() % 1e6}`, at: now(), cashier: c.user!.name }); const paid = money(i.paid + b.amount); update('invoices', i.id, { paid, status: paid >= i.total - 0.001 ? 'paid' : 'partial' }); });
  audit(c.actor(), 'payment.record', 'invoice', i.id, 'ok', `method=${b.method}`); return { balance: money(bal - b.amount) };
});
POST('/api/finance/invoices/:id/void', 'fin:bill', (c) => { const i = get('SELECT * FROM invoices WHERE id=?', int(c.params.id)); if (!i) throw new HttpError(404, 'not_found'); if (i.paid > 0) throw new HttpError(409, 'has_payments', 'Invoices with payments cannot be voided'); update('invoices', i.id, { status: 'void' }); audit(c.actor(), 'invoice.void', 'invoice', i.id); return { ok: true }; });
GET('/api/finance/claims', 'fin:read', () => ({ claims: all("SELECT c.*, p.first_name||' '||p.last_name patient, i.number FROM claims c JOIN patients p ON p.id=c.patient_id JOIN invoices i ON i.id=c.invoice_id ORDER BY c.id DESC LIMIT 150") }));
POST('/api/finance/claims', 'fin:claims', (c) => {
  const b = c.parse(z.object({ invoice_id: z.number().int() })), i = get('SELECT * FROM invoices WHERE id=?', b.invoice_id); if (!i) throw new HttpError(404, 'not_found');
  const ins = get('SELECT * FROM insurance WHERE patient_id=? ORDER BY id DESC LIMIT 1', i.patient_id); if (!ins) throw new HttpError(409, 'no_insurance', 'Patient has no insurance on file');
  if (get('SELECT 1 FROM claims WHERE invoice_id=? AND status<>?', i.id, 'rejected')) throw new HttpError(409, 'claim_exists');
  return { id: insert('claims', { invoice_id: i.id, patient_id: i.patient_id, insurer: ins.provider, amount: money(i.total * ins.coverage_pct / 100), status: 'draft' }) };
});
POST('/api/finance/claims/:id/submit', 'fin:claims', (c) => { const cl = get('SELECT * FROM claims WHERE id=?', int(c.params.id)); if (!cl || !['draft', 'rejected'].includes(cl.status)) throw new HttpError(409, 'invalid_transition'); update('claims', cl.id, { status: 'submitted', submitted_at: now(), reason: null }); audit(c.actor(), 'claim.submit', 'claim', cl.id); return { ok: true }; });
POST('/api/finance/claims/:id/decision', 'fin:claims', (c) => {
  const cl = get('SELECT * FROM claims WHERE id=?', int(c.params.id)); if (!cl) throw new HttpError(404, 'not_found');
  const b = c.parse(z.object({ status: z.enum(['approved', 'rejected', 'paid']), reason: z.string().max(200).optional() }));
  if (b.status === 'rejected' && !b.reason) throw new HttpError(422, 'reason_required'); if (b.status === 'paid' && cl.status !== 'approved') throw new HttpError(409, 'invalid_transition', 'Only approved claims can be marked paid');
  tx(() => { update('claims', cl.id, { status: b.status, reason: b.reason ?? null }); if (b.status === 'paid') { const i = get('SELECT * FROM invoices WHERE id=?', cl.invoice_id); if (!i) throw new HttpError(404, 'invoice_not_found'); const paid = money(Math.min(i.total, i.paid + cl.amount)); insert('payments', { invoice_id: i.id, amount: money(paid - i.paid), method: 'insurance', ref: `CLM${cl.id}`, at: now(), cashier: c.user!.name }); update('invoices', i.id, { paid, status: paid >= i.total - 0.001 ? 'paid' : 'partial' }); } });
  audit(c.actor(), 'claim.decision', 'claim', cl.id, 'ok', b.status); return { ok: true };
});
POST('/api/finance/insurance/:id/verify', ['fin:claims', 'patients:write'] as any, (c) => {
  const ins = get('SELECT * FROM insurance WHERE id=?', int(c.params.id)); if (!ins) throw new HttpError(404, 'not_found');
  // SIMULATED eligibility check: replace with your clearinghouse / payer API (X12 270/271 or FHIR CoverageEligibilityRequest).
  update('insurance', ins.id, { status: 'verified', verified_at: now() }); audit(c.actor(), 'insurance.verify', 'patient', ins.patient_id, 'ok', 'simulated');
  return { status: 'verified', mode: 'simulated', note: 'Eligibility response is simulated — connect a payer/clearinghouse integration.' };
});
GET('/api/finance/expenses', 'fin:read', () => ({ expenses: all('SELECT * FROM expenses ORDER BY date DESC, id DESC LIMIT 100') }));
POST('/api/finance/expenses', 'fin:expense', (c) => {
  const b = c.parse(z.object({ category: z.enum(['Payroll', 'Medical supplies', 'Pharmaceuticals', 'Utilities', 'Equipment', 'Maintenance']), department: z.string().max(40), amount: z.number().positive().max(10_000_000), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), description: z.string().max(200).optional() }));
  const id = insert('expenses', { ...b, recorded_by: c.user!.name }); audit(c.actor(), 'expense.create', 'expense', id); return { id };
});

// ======================= Workforce =======================
GET('/api/hr/staff', 'hr:read', (c) => {
  const q = (c.query.q || '').trim(), t = new Date().toISOString().slice(0, 10), on = new Set(staffToday().onDutyNow.map((s: any) => s.staff_id));
  return { staff: all("SELECT s.*, (SELECT MIN(expires_on) FROM credentials WHERE staff_id=s.id) next_expiry FROM staff s WHERE (?='' OR s.name LIKE ? ESCAPE '\\' OR s.department LIKE ? ESCAPE '\\' OR s.role LIKE ? ESCAPE '\\') ORDER BY s.department, s.name", q, like(q), like(q), like(q)).map((s: any) => ({ ...s, on_duty: on.has(s.id), credential_alert: s.next_expiry ? (s.next_expiry < t ? 'expired' : s.next_expiry < new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10) ? 'expiring' : null) : null })) };
});
POST('/api/hr/staff', 'hr:write', (c) => {
  const b = c.parse(z.object({ name: z.string().trim().min(3).max(80), role: z.string().trim().min(2).max(40), department: z.string().trim().min(2).max(40), email: z.string().email().max(100).optional() }));
  const id = insert('staff', { ...b, hire_date: now().slice(0, 10), status: 'active' }); audit(c.actor(), 'staff.create', 'staff', id); return { id };
});
PATCH('/api/hr/staff/:id', 'hr:write', (c) => { const id = int(c.params.id), b = c.parse(z.object({ status: z.enum(['active', 'on_leave', 'inactive']).optional(), department: z.string().max(40).optional() })); update('staff', id, Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined))); audit(c.actor(), 'staff.update', 'staff', id); return { ok: true }; });
GET('/api/hr/shifts', 'hr:read', (c) => {
  const from = c.query.from || new Date().toISOString().slice(0, 10), to = c.query.to || new Date(Date.now() + 6 * 86400000).toISOString().slice(0, 10);
  return { shifts: all('SELECT sh.*, s.name, s.role FROM shifts sh JOIN staff s ON s.id=sh.staff_id WHERE sh.date BETWEEN ? AND ? ORDER BY sh.date, sh.start, s.name', from, to), from, to };
});
POST('/api/hr/shifts', 'hr:write', (c) => {
  const b = c.parse(z.object({ staff_id: z.number().int(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), type: z.enum(['Day', 'Evening', 'Night']) })), s = get('SELECT * FROM staff WHERE id=?', b.staff_id); if (!s) throw new HttpError(404, 'staff_not_found');
  if (get('SELECT 1 FROM shifts WHERE staff_id=? AND date=?', b.staff_id, b.date)) throw new HttpError(409, 'shift_conflict', 'Staff member already has a shift that day');
  if (get("SELECT 1 FROM leave_requests WHERE staff_id=? AND status='approved' AND from_date<=? AND to_date>=?", b.staff_id, b.date, b.date)) throw new HttpError(409, 'on_leave', 'Staff member is on approved leave');
  const [st, en] = b.type === 'Day' ? ['07:00', '15:00'] : b.type === 'Evening' ? ['15:00', '23:00'] : ['23:00', '07:00'];
  const id = insert('shifts', { staff_id: b.staff_id, date: b.date, type: b.type, start: st, end: en, department: s.department }); audit(c.actor(), 'shift.create', 'staff', b.staff_id); return { id };
});
POST('/api/hr/clock', undefined, (c) => {
  const s = get('SELECT * FROM staff WHERE user_id=?', c.user!.id); if (!s) throw new HttpError(403, 'not_staff');
  const d = now().slice(0, 10), a = get('SELECT * FROM attendance WHERE staff_id=? AND date=?', s.id, d);
  if (!a) { insert('attendance', { staff_id: s.id, date: d, clock_in: now().slice(11, 16), status: 'present' }); audit(c.actor(), 'attendance.clock_in', 'staff', s.id); return { action: 'clock_in' }; }
  if (!a.clock_out) { update('attendance', a.id, { clock_out: now().slice(11, 16) }); audit(c.actor(), 'attendance.clock_out', 'staff', s.id); return { action: 'clock_out' }; }
  if (!a.clock_in) { update('attendance', a.id, { clock_in: now().slice(11, 16) }); return { action: 'clock_in' }; }
  throw new HttpError(409, 'already_clocked_out');
});
GET('/api/hr/attendance', 'hr:read', (c) => { const d = c.query.date || new Date().toISOString().slice(0, 10); return { date: d, rows: all('SELECT a.*, s.name, s.department FROM attendance a JOIN staff s ON s.id=a.staff_id WHERE a.date=? ORDER BY s.name', d) }; });
GET('/api/hr/leave', 'hr:read', () => ({ requests: all('SELECT l.*, s.name, s.department FROM leave_requests l JOIN staff s ON s.id=l.staff_id ORDER BY l.status=\'pending\' DESC, l.from_date') }));
POST('/api/hr/leave', 'hr:write', (c) => {
  const b = c.parse(z.object({ staff_id: z.number().int(), type: z.enum(['annual', 'sick', 'conference', 'unpaid']), from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().max(200).optional() }));
  if (b.to_date < b.from_date) throw new HttpError(422, 'validation_failed', 'to_date before from_date'); return { id: insert('leave_requests', { ...b, status: 'pending' }) };
});
POST('/api/hr/leave/:id/decision', 'hr:write', (c) => { const l = get('SELECT * FROM leave_requests WHERE id=?', int(c.params.id)); if (!l || l.status !== 'pending') throw new HttpError(409, 'invalid_transition'); const b = c.parse(z.object({ status: z.enum(['approved', 'rejected']) })); update('leave_requests', l.id, { status: b.status, decided_by: c.user!.name }); audit(c.actor(), 'leave.decision', 'staff', l.staff_id, 'ok', b.status); return { ok: true }; });
GET('/api/hr/credentials', 'hr:read', () => ({ credentials: all('SELECT c.*, s.name, s.department, CAST(julianday(c.expires_on)-julianday(date(\'now\')) AS INTEGER) days_left FROM credentials c JOIN staff s ON s.id=c.staff_id ORDER BY c.expires_on LIMIT 120') }));
POST('/api/hr/credentials', 'hr:write', (c) => { const b = c.parse(z.object({ staff_id: z.number().int(), kind: z.string().trim().min(3).max(60), number: z.string().max(40).optional(), expires_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })); return { id: insert('credentials', b) }; });
GET('/api/hr/workload', 'hr:read', () => {
  const sd = staffToday(), ratio: Record<string, number> = { icu: 2, general: 6, surgical: 5, maternity: 5, paeds: 5, isolation: 4 };
  const wards = all("SELECT w.id, w.name, w.type, w.department, (SELECT COUNT(*) FROM beds b WHERE b.ward_id=w.id AND b.status='occupied') occ FROM wards w").map((w: any) => { const nurses = sd.onDutyNow.filter((s: any) => s.role === 'Nurse' && s.department === w.department).length, need = Math.ceil(w.occ / (ratio[w.type] ?? 6)); return { ward: w.name, occupied: w.occ, nurses_on_duty: nurses, nurses_required: need, gap: Math.max(0, need - nurses) }; });
  const perf = all("SELECT s.name, s.department, s.role, s.workload_pct, ROUND(s.rating,1) rating, (SELECT COUNT(*) FROM appointments a WHERE a.staff_id=s.id AND a.status='completed' AND a.starts_at>=date('now','-30 days')) appts_30d, (SELECT COUNT(*) FROM attendance t WHERE t.staff_id=s.id AND t.status='late' AND t.date>=date('now','-30 days')) late_30d FROM staff s WHERE s.status='active' AND s.role IN ('Doctor','Nurse') ORDER BY s.workload_pct DESC LIMIT 40");
  return { wards, performance: perf, on_duty_now: sd.onDutyNow.length, rostered_today: sd.rostered.length, note: 'Ratios are illustrative demo staffing rules, not a safe-staffing standard.' };
});

// ======================= Appointments =======================
const SLOTS = Array.from({ length: 24 }, (_, i) => { const m = 9 * 60 + i * 20; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }).filter((s) => !(s >= '12:00' && s < '13:00'));
GET('/api/appointments/doctors', ['appt:read', 'portal:self'] as any, () => ({ doctors: all("SELECT id, name, department FROM staff WHERE role='Doctor' AND status='active' ORDER BY department") }));
function freeSlots(staffId: number, date: string) {
  const taken = new Set(all("SELECT starts_at FROM appointments WHERE staff_id=? AND substr(starts_at,1,10)=? AND status NOT IN ('cancelled','no_show')", staffId, date).map((a: any) => a.starts_at.slice(11, 16)));
  if (get("SELECT 1 FROM leave_requests WHERE staff_id=? AND status='approved' AND from_date<=? AND to_date>=?", staffId, date, date)) return [];
  return SLOTS.filter((s) => !taken.has(s) && `${date}T${s}:00.000Z` > now());
}
GET('/api/appointments/availability', ['appt:read', 'portal:self'] as any, (c) => { const sid = int(c.query.staff_id, 'staff_id'), d = c.query.date || ''; if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new HttpError(400, 'bad_date'); return { slots: freeSlots(sid, d) }; });
GET('/api/appointments', 'appt:read', (c) => {
  const d = c.query.date || new Date().toISOString().slice(0, 10), dep = c.query.department || '';
  return {
    date: d, appointments: all("SELECT a.*, p.first_name||' '||p.last_name patient, p.mrn, s.name doctor FROM appointments a JOIN patients p ON p.id=a.patient_id JOIN staff s ON s.id=a.staff_id WHERE substr(a.starts_at,1,10)=? AND (?='' OR a.department=?) ORDER BY a.starts_at", d, dep, dep),
    waiting_list: all("SELECT w.*, p.first_name||' '||p.last_name patient, p.mrn FROM waiting_list w JOIN patients p ON p.id=w.patient_id ORDER BY w.priority='urgent' DESC, w.added_at"),
    reminders: all("SELECT r.*, p.first_name||' '||p.last_name patient, a.starts_at FROM reminders r JOIN appointments a ON a.id=r.appointment_id JOIN patients p ON p.id=a.patient_id ORDER BY r.scheduled_for DESC LIMIT 20"),
    departments: [...new Set(all("SELECT department FROM staff WHERE role='Doctor'").map((x: any) => x.department))],
  };
});
function book(actor: any, patientId: number, staffId: number, startsAt: string, reason: string, nested = false) {
  const s = get('SELECT * FROM staff WHERE id=? AND role=?', staffId, 'Doctor'); if (!s) throw new HttpError(404, 'doctor_not_found');
  const t = iso(startsAt), date = t.slice(0, 10), hhmm = t.slice(11, 16);
  if (t <= now()) throw new HttpError(422, 'in_past'); if (!SLOTS.includes(hhmm)) throw new HttpError(422, 'invalid_slot', 'Choose a published slot');
  return (nested ? (f: () => number) => f() : tx)(() => {
    if (!freeSlots(staffId, date).includes(hhmm)) throw new HttpError(409, 'slot_taken', 'That slot is no longer available');
    if (get("SELECT 1 FROM appointments WHERE patient_id=? AND starts_at=? AND status NOT IN ('cancelled','no_show')", patientId, t)) throw new HttpError(409, 'patient_double_booked');
    const id = insert('appointments', { patient_id: patientId, staff_id: staffId, department: s.department, starts_at: t, status: 'scheduled', reason, created_at: now() });
    insert('reminders', { appointment_id: id, channel: 'sms', scheduled_for: new Date(new Date(t).getTime() - 86400000).toISOString(), status: 'queued' });
    audit(actor, 'appointment.book', 'patient', patientId, 'ok', `appt=${id}`); return id;
  });
}
const apptBody = z.object({ patient_id: z.number().int(), staff_id: z.number().int(), starts_at: z.string(), reason: z.string().trim().min(3).max(120).default('Consultation') });
POST('/api/appointments', 'appt:write', (c) => { const b = c.parse(apptBody); patientOr404(b.patient_id); return { id: book(c.actor(), b.patient_id, b.staff_id, b.starts_at, b.reason) }; });
POST('/api/portal/appointments', 'portal:self', (c) => { const b = c.parse(apptBody.omit({ patient_id: true })); if (!c.user!.patient_id) throw new HttpError(403, 'no_patient_link'); return { id: book(c.actor(), c.user!.patient_id, b.staff_id, b.starts_at, b.reason) }; });
POST('/api/appointments/:id/reschedule', 'appt:write', (c) => {
  const a = get('SELECT * FROM appointments WHERE id=?', int(c.params.id)); if (!a || a.status !== 'scheduled') throw new HttpError(409, 'invalid_transition');
  const b = c.parse(z.object({ staff_id: z.number().int().optional(), starts_at: z.string() })), staff = b.staff_id ?? a.staff_id;
  tx(() => { run("UPDATE appointments SET status='cancelled' WHERE id=?", a.id); book(c.actor(), a.patient_id, staff, b.starts_at, a.reason || 'Consultation', true); });
  audit(c.actor(), 'appointment.reschedule', 'patient', a.patient_id, 'ok', `appt=${a.id}`); return { ok: true };
});
POST('/api/appointments/:id/cancel', 'appt:write', (c) => {
  const a = get('SELECT * FROM appointments WHERE id=?', int(c.params.id)); if (!a || a.status !== 'scheduled') throw new HttpError(409, 'invalid_transition');
  update('appointments', a.id, { status: 'cancelled' }); audit(c.actor(), 'appointment.cancel', 'patient', a.patient_id, 'ok', `appt=${a.id}`);
  const cand = get("SELECT w.*, p.first_name||' '||p.last_name patient FROM waiting_list w JOIN patients p ON p.id=w.patient_id WHERE w.department=? ORDER BY w.priority='urgent' DESC, w.added_at LIMIT 1", a.department);
  return { ok: true, slot_freed: a.starts_at, waitlist_candidate: cand ? { id: cand.id, patient: cand.patient, priority: cand.priority } : null };
});
POST('/api/appointments/:id/checkin', 'appt:write', (c) => { const a = get('SELECT * FROM appointments WHERE id=?', int(c.params.id)); if (!a || a.status !== 'scheduled') throw new HttpError(409, 'invalid_transition'); if (a.starts_at.slice(0, 10) !== now().slice(0, 10)) throw new HttpError(409, 'not_today', 'Check-in is only available on the day'); update('appointments', a.id, { status: 'checked_in' }); audit(c.actor(), 'appointment.checkin', 'patient', a.patient_id); return { ok: true }; });
POST('/api/appointments/:id/complete', 'appt:write', (c) => { const a = get('SELECT * FROM appointments WHERE id=?', int(c.params.id)); if (!a || a.status !== 'checked_in') throw new HttpError(409, 'invalid_transition', 'Patient must be checked in'); update('appointments', a.id, { status: 'completed' }); return { ok: true }; });
POST('/api/appointments/waiting', 'appt:write', (c) => {
  const b = c.parse(z.object({ patient_id: z.number().int(), department: z.string().max(40), priority: z.enum(['routine', 'urgent']).default('routine'), note: z.string().max(200).optional() })); patientOr404(b.patient_id);
  return { id: insert('waiting_list', { ...b, added_at: now() }) };
});
POST('/api/appointments/waiting/:id/promote', 'appt:write', (c) => {
  const w = get('SELECT * FROM waiting_list WHERE id=?', int(c.params.id)); if (!w) throw new HttpError(404, 'not_found');
  const b = c.parse(z.object({ staff_id: z.number().int(), starts_at: z.string() })); const id = book(c.actor(), w.patient_id, b.staff_id, b.starts_at, 'From waiting list'); run('DELETE FROM waiting_list WHERE id=?', w.id); return { id };
});
POST('/api/appointments/reminders/run', 'appt:write', (c) => {
  // Delivery is SIMULATED (status flip). Integration point: SMS/e-mail gateway; send only minimal details (no clinical content).
  const r = run("UPDATE reminders SET status='sent' WHERE status='queued' AND scheduled_for<=?", now()); audit(c.actor(), 'reminders.run', 'reminder', null, 'ok', `n=${r.changes}`); return { sent: Number(r.changes), mode: 'simulated' };
});
void can;
