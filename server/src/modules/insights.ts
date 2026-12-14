import { z } from 'zod';
import { GET, POST, PATCH, DELETE, route, HttpError } from '../http.ts';
import { all, get, run, insert, update, tx, now } from '../db.ts';
import { audit } from '../audit.ts';
import { sha256 } from '../crypto.ts';
import { can } from '../rbac.ts';
import { minutesSince } from '../lib.ts';
import { news2 } from '../knowledge.ts';
import { admitToBed, ED_TARGET_MIN } from './ops.ts';

/** Seasonal-naive + trend projection with an ~80% band. Statistical projection on the supplied history only. */
export function forecast(series: { date: string; v: number }[], horizon: number) {
  const hist = series.slice(-56).filter((h) => h && Number.isFinite(h.v) && !isNaN(Date.parse(h.date + 'T00:00:00Z')));
  if (hist.length < 14) return [];
  const dow = (d: string) => new Date(d + 'T00:00:00Z').getUTCDay(), mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
  const overall = mean(hist.map((h) => h.v)), factor = Array.from({ length: 7 }, (_, d) => { const xs = hist.filter((h) => dow(h.date) === d).map((h) => h.v); const raw = xs.length && overall ? mean(xs) / overall : 1; return Number.isFinite(raw) && raw > 0.05 ? raw : 1; });
  const de = hist.slice(-28).map((h) => h.v / factor[dow(h.date)]), n = de.length, xm = (n - 1) / 2, ym = mean(de);
  const denom = de.reduce((s, _, i) => s + (i - xm) ** 2, 0);
  const slope = denom ? de.reduce((s, y, i) => s + (i - xm) * (y - ym), 0) / denom : 0, level = ym + slope * (n - 1 - xm);
  const resid = de.map((y, i) => y - (ym + slope * (i - xm))), sd = Math.sqrt(mean(resid.map((r) => r * r)));
  const last = new Date(hist[hist.length - 1].date + 'T00:00:00Z');
  if (isNaN(last.getTime())) return [];
  return Array.from({ length: horizon }, (_, h) => { const d = new Date(last.getTime() + (h + 1) * 86400000), ds = d.toISOString().slice(0, 10), f = factor[d.getUTCDay()], v = (level + slope * (h + 1)) * f, band = 1.28 * sd * f * Math.sqrt(1 + (h + 1) / 14); return { date: ds, v: Math.round(v * 10) / 10, lo: Math.round((v - band) * 10) / 10, hi: Math.round((v + band) * 10) / 10 }; });
}
const metricSeries = (col: string, days = 120) => all(`SELECT date, ${col} v FROM metrics_daily ORDER BY date DESC LIMIT ?`, days).reverse() as { date: string; v: number }[];
const today = () => new Date().toISOString().slice(0, 10);
const onShiftNow = (s: any) => { if (!s?.start || !s?.end) return false; const h = new Date().getUTCHours() + new Date().getUTCMinutes() / 60, [a] = s.start.split(':').map(Number), [b] = s.end.split(':').map(Number); return a < b ? h >= a && h < b : h >= a || h < b; };
function staffToday() {
  const shifts = all("SELECT sh.*, s.role, s.name FROM shifts sh JOIN staff s ON s.id=sh.staff_id WHERE sh.date=? AND s.status='active'", today());
  const onLeave = new Set(all("SELECT staff_id FROM leave_requests WHERE status='approved' AND from_date<=? AND to_date>=?", today(), today()).map((l: any) => l.staff_id));
  const rostered = shifts.filter((s: any) => !onLeave.has(s.staff_id));
  return { rostered, onDutyNow: rostered.filter(onShiftNow), total: get<any>("SELECT COUNT(*) n FROM staff WHERE status='active'").n };
}

function alerts(limit = 10) {
  const out: { severity: 'critical' | 'warning' | 'info'; title: string; detail: string; route: string; ts?: string }[] = [];
  for (const l of all("SELECT l.*, p.first_name||' '||p.last_name pn FROM lab_orders l JOIN patients p ON p.id=l.patient_id WHERE l.flag IN ('LL','HH') AND l.critical_ack_at IS NULL AND l.value IS NOT NULL ORDER BY l.resulted_at DESC")) out.push({ severity: 'critical', title: `Critical lab: ${l.test_name} ${l.value} ${l.unit}`, detail: `${l.pn} — unacknowledged ${minutesSince(l.resulted_at)} min`, route: 'lab', ts: l.resulted_at });
  for (const i of all("SELECT i.*, p.first_name||' '||p.last_name pn FROM imaging_orders i JOIN patients p ON p.id=i.patient_id WHERE i.critical=1 AND i.critical_ack_at IS NULL")) out.push({ severity: 'critical', title: `Critical imaging: ${i.modality} ${i.body_part}`, detail: `${i.pn} — ${i.impression}`, route: 'radiology', ts: i.reported_at });
  for (const v of all("SELECT v.*, p.first_name||' '||p.last_name pn FROM ed_visits v JOIN patients p ON p.id=v.patient_id WHERE v.escalated=1 AND v.status NOT IN ('discharged','admitted')")) out.push({ severity: 'critical', title: 'ED escalation active', detail: `${v.pn} — ${v.escalation_note}`, route: 'emergency' });
  for (const a of all("SELECT a.patient_id, p.first_name||' '||p.last_name pn, b.label FROM admissions a JOIN patients p ON p.id=a.patient_id JOIN beds b ON b.id=a.bed_id WHERE a.status<>'discharged'")) {
    const v = get('SELECT * FROM vitals WHERE patient_id=? ORDER BY recorded_at DESC LIMIT 1', a.patient_id); if (!v) continue;
    const n = news2(v); if (n.level === 'high') out.push({ severity: 'critical', title: `NEWS2 ${n.score} — ${a.pn}`, detail: `${a.label}: ${n.response}`, route: 'workspace' }); else if (n.level === 'medium') out.push({ severity: 'warning', title: `NEWS2 ${n.score} — ${a.pn}`, detail: `${a.label}: ${n.response}`, route: 'workspace' });
  }
  for (const d of all('SELECT * FROM drugs WHERE daily_use > 0 AND stock < daily_use*3')) out.push({ severity: 'warning', title: `Low stock: ${d.name}`, detail: `${d.stock} ${d.unit} ≈ ${(d.stock / d.daily_use).toFixed(1)} days cover`, route: 'pharmacy' });
  const exp = get<any>("SELECT COUNT(*) n FROM drugs WHERE expiry_date < date('now')").n; if (exp) out.push({ severity: 'warning', title: `${exp} expired stock line(s) in pharmacy`, detail: 'Quarantine and dispose per policy', route: 'pharmacy' });
  const w = { critical: 0, warning: 1, info: 2 }; return out.sort((a, b) => w[a.severity] - w[b.severity]).slice(0, limit);
}

function bedStats(dept?: string) {
  const rows = all(`SELECT b.status, w.type, w.department FROM beds b JOIN wards w ON w.id=b.ward_id ${dept ? 'WHERE w.department=?' : ''}`, ...(dept ? [dept] : []));
  const usable = rows.filter((r: any) => r.status !== 'maintenance'), occ = rows.filter((r: any) => r.status === 'occupied'), icu = rows.filter((r: any) => r.type === 'icu' && r.status !== 'maintenance');
  return { total: rows.length, occupied: occ.length, available: rows.filter((r: any) => r.status === 'available').length, occupancy_pct: usable.length ? Math.round((occ.length / usable.length) * 100) : 0, icu_total: icu.length, icu_occupied: icu.filter((r: any) => r.status === 'occupied').length };
}

// ---------------- Predictive Hospital Radar + Resource Brain ----------------
interface Risk { id: string; severity: 'high' | 'medium' | 'low'; title: string; why: string; evidence: string; action: string; eta_hours?: number; route: string }
function radar() {
  const risks: Risk[] = [], resources: { title: string; detail: string; kind: string }[] = [], suggestions: any[] = [];
  const beds = bedStats(), fAdm = forecast(metricSeries('admissions'), 3), admPerDay = fAdm[0]?.v ?? 22;
  const awaiting = all("SELECT v.id, v.patient_id, v.esi, v.complaint, v.arrived_at, p.first_name||' '||p.last_name name FROM ed_visits v JOIN patients p ON p.id=v.patient_id WHERE v.status='awaiting_admission' ORDER BY v.esi, v.arrived_at");
  const freeBeds = all("SELECT b.id, b.label, b.isolation, w.name ward, w.type, w.department FROM beds b JOIN wards w ON w.id=b.ward_id WHERE b.status='available' ORDER BY w.type='general' DESC, b.id");
  if (awaiting.length) risks.push({ id: 'ed-boarding', severity: freeBeds.filter((b: any) => !b.isolation).length < awaiting.length ? 'high' : 'medium', title: `${awaiting.length} ED patient(s) awaiting inpatient beds`, why: 'Boarding blocks ED rooms and extends waits for new arrivals.', evidence: `${freeBeds.length} free inpatient beds; longest wait ${Math.max(...awaiting.map((a: any) => minutesSince(a.arrived_at)))} min`, action: 'Assign beds from Resource Brain suggestions below', route: 'beds' });
  for (const w of all('SELECT w.*, (SELECT COUNT(*) FROM beds b WHERE b.ward_id=w.id) cap, (SELECT COUNT(*) FROM beds b WHERE b.ward_id=w.id AND b.status=\'occupied\') occ, (SELECT COUNT(*) FROM beds b WHERE b.ward_id=w.id AND b.status=\'available\') free FROM wards w')) {
    const pct = w.cap ? Math.round((w.occ / w.cap) * 100) : 0, share = beds.total ? w.cap / beds.total : 0, perHour = (admPerDay * share) / 24, eta = w.free / Math.max(perHour, 0.02);
    if (pct >= 85 && w.type !== 'isolation') risks.push({ id: `cap-${w.id}`, severity: pct >= 92 ? 'high' : 'medium', title: `${w.name} at ${pct}% occupancy`, why: `At the projected admission rate (${admPerDay}/day hospital-wide) the ward fills in ≈ ${Math.max(1, Math.round(eta))} h.`, evidence: `${w.occ}/${w.cap} beds occupied, ${w.free} free`, action: 'Expedite pending discharges; prepare overflow beds', eta_hours: Math.max(1, Math.round(eta)), route: 'beds' });
    if (pct < 60 && w.free >= 3) resources.push({ kind: 'beds', title: `${w.name}: ${w.free} free beds (${pct}% occupied)`, detail: 'Underused capacity — candidate for overflow or elective admissions' });
  }
  const breaches = all("SELECT esi, arrived_at FROM ed_visits WHERE status IN ('waiting','triaged')").filter((v: any) => minutesSince(v.arrived_at) > ED_TARGET_MIN[v.esi ?? 3]);
  if (breaches.length) risks.push({ id: 'ed-wait', severity: breaches.some((b: any) => (b.esi ?? 3) <= 2) ? 'high' : 'medium', title: `${breaches.length} ED patient(s) beyond target wait`, why: 'Waiting-time targets are exceeded for untreated patients.', evidence: `Targets: ESI2 10 min, ESI3 30 min, ESI4 60 min`, action: 'Allocate rooms / call in additional ED clinician', route: 'emergency' });
  const stuck = all("SELECT a.id, a.admitted_at, dp.* FROM admissions a LEFT JOIN discharge_plans dp ON dp.admission_id=a.id WHERE a.status='pending_discharge'").filter((a: any) => (a.clinical_clearance + a.med_reconciliation + a.billing_clearance + a.documentation + a.follow_up) < 5);
  if (stuck.length) risks.push({ id: 'discharge', severity: stuck.length >= 4 ? 'high' : 'medium', title: `${stuck.length} discharge(s) not yet completed`, why: 'Each incomplete step holds a bed that downstream ED patients need.', evidence: 'Typical blockers: reconciliation, documentation, follow-up booking', action: 'Open the Discharge Orchestrator and clear blockers', route: 'discharge' });
  const crit = all("SELECT resulted_at FROM lab_orders WHERE flag IN ('LL','HH') AND critical_ack_at IS NULL AND value IS NOT NULL");
  if (crit.length) risks.push({ id: 'crit-lab', severity: 'high', title: `${crit.length} critical lab result(s) unacknowledged`, why: 'Critical values need documented clinician acknowledgement.', evidence: `Oldest ${Math.max(...crit.map((c: any) => minutesSince(c.resulted_at)))} min`, action: 'Escalate to the responsible clinician', route: 'lab' });
  for (const d of all('SELECT * FROM drugs WHERE daily_use>0 AND stock/daily_use < 5 ORDER BY stock/daily_use LIMIT 3')) risks.push({ id: `rx-${d.id}`, severity: d.stock / d.daily_use < 2 ? 'high' : 'medium', title: `${d.name} stock-out in ≈ ${(d.stock / d.daily_use).toFixed(1)} days`, why: `Usage ${d.daily_use}/day vs ${d.stock} ${d.unit} on hand.`, evidence: `Reorder level ${d.reorder_level}`, action: 'Raise purchase order', eta_hours: Math.round((d.stock / d.daily_use) * 24), route: 'pharmacy' });
  const hot = all("SELECT department, ROUND(AVG(workload_pct)) w, COUNT(*) n FROM staff WHERE status='active' AND role IN ('Nurse','Doctor') GROUP BY department HAVING AVG(workload_pct) >= 80");
  for (const h of hot) risks.push({ id: `wl-${h.department}`, severity: h.w >= 90 ? 'high' : 'low', title: `${h.department} workload averaging ${h.w}%`, why: 'Sustained high workload raises error and burnout risk.', evidence: `${h.n} clinical staff`, action: 'Rebalance rota or request float staff', route: 'workforce' });
  for (const t of all("SELECT * FROM theatres WHERE status='available'")) resources.push({ kind: 'theatre', title: `${t.name} idle`, detail: 'Available now — consider releasing for urgent or add-on cases' });
  const cool = all("SELECT name, department, workload_pct FROM staff WHERE status='active' AND role IN ('Nurse') AND workload_pct < 50 LIMIT 3"); if (cool.length) resources.push({ kind: 'staff', title: `${cool.length} nurses under 50% workload`, detail: `${cool.map((c: any) => c.department).join(', ')} — candidates to float to high-load wards` });
  // actionable suggestions: ED boarders → best-fit free bed
  const used = new Set<number>();
  for (const a of awaiting) { const bed = freeBeds.find((b: any) => !used.has(b.id) && !b.isolation && b.type !== 'icu'); if (bed) { used.add(bed.id); suggestions.push({ type: 'assign_bed', title: `Move ${a.name} (ESI ${a.esi}) to ${bed.ward} · ${bed.label}`, reason: `${minutesSince(a.arrived_at)} min boarded in ED; bed is clean and available`, visit_id: a.id, patient_id: a.patient_id, bed_id: bed.id }); } }
  const rank = { high: 0, medium: 1, low: 2 }; risks.sort((a, b) => rank[a.severity] - rank[b.severity]);
  return { risks, resources, suggestions, generated_at: now(), basis: 'Live operational data + statistical projection (synthetic demo data)' };
}
GET('/api/radar', 'radar:view', (c) => { audit(c.actor(), 'radar.view', 'radar', null); return radar(); });
POST('/api/radar/apply', ['radar:view'], (c) => {
  if (!can(c.user!.role, 'beds:write')) throw new HttpError(403, 'forbidden', 'Bed assignment requires bed-management permission');
  const b = c.parse(z.object({ type: z.literal('assign_bed'), visit_id: z.number().int(), patient_id: z.number().int(), bed_id: z.number().int() }));
  const adm = admitToBed(c.actor(), b.bed_id, { patient_id: b.patient_id, ed_visit_id: b.visit_id }); audit(c.actor(), 'radar.apply', 'patient', b.patient_id); return { admission_id: adm };
});

// ---------------- Executive command center ----------------
GET('/api/dashboard', 'dashboard:view', (c) => {
  const range = [7, 30, 90].includes(Number(c.query.range)) ? Number(c.query.range) : 30, dept = c.query.dept && c.query.dept !== 'all' ? c.query.dept : undefined;
  audit(c.actor(), 'dashboard.view', 'dashboard', null);
  const m = all('SELECT * FROM metrics_daily ORDER BY date DESC LIMIT ?', range).reverse(), beds = bedStats(dept), sd = staffToday();
  const adm = get<any>(`SELECT COUNT(*) n FROM admissions a ${dept ? 'JOIN wards w ON w.id=a.ward_id' : ''} WHERE a.status<>'discharged' ${dept ? 'AND w.department=?' : ''}`, ...(dept ? [dept] : [])).n;
  const ed = all("SELECT status, esi, arrived_at FROM ed_visits WHERE status NOT IN ('discharged','admitted')");
  const today0 = new Date(); today0.setUTCHours(0, 0, 0, 0);
  const flow = [['ED arrivals (24h)', get<any>('SELECT COUNT(*) n FROM ed_visits WHERE arrived_at>=?', new Date(Date.now() - 86400000).toISOString()).n], ['Triaged', get<any>('SELECT COUNT(*) n FROM ed_visits WHERE triaged_at>=?', new Date(Date.now() - 86400000).toISOString()).n], ['Seen by clinician', get<any>('SELECT COUNT(*) n FROM ed_visits WHERE seen_at>=?', new Date(Date.now() - 86400000).toISOString()).n], ['Admitted', get<any>("SELECT COUNT(*) n FROM ed_visits WHERE status='admitted' OR status='awaiting_admission'").n], ['Discharged home', get<any>("SELECT COUNT(*) n FROM ed_visits WHERE status='discharged' AND closed_at>=?", new Date(Date.now() - 86400000).toISOString()).n]].map(([label, value]) => ({ label, value }));
  const fin0 = can(c.user!.role, 'fin:read'); const depts = all('SELECT DISTINCT department FROM wards').map((w: any) => w.department).map((d: string) => {
    const b = bedStats(d), st = get<any>("SELECT ROUND(AVG(workload_pct)) wl, ROUND(AVG(rating),1) rt FROM staff WHERE department=? AND status='active'", d), rev = get<any>("SELECT COALESCE(SUM(total),0) r FROM invoices WHERE department=? AND issued_at>=?", d, new Date(Date.now() - 30 * 86400000).toISOString()).r;
    const los = get<any>("SELECT AVG((julianday('now')-julianday(a.admitted_at))) l FROM admissions a JOIN wards w ON w.id=a.ward_id WHERE w.department=? AND a.status<>'discharged'", d).l;
    return { department: d, occupancy_pct: b.occupancy_pct, patients: b.occupied, workload_pct: st?.wl ?? 0, rating: st?.rt ?? 0, revenue_30d: fin0 ? Math.round(rev) : null, avg_los_days: los ? Math.round(los * 10) / 10 : 0 };
  });
  const monthRev = m.slice(-30).reduce((s: number, x: any) => s + x.revenue, 0), outstanding = get<any>("SELECT COALESCE(SUM(total-paid),0) b FROM invoices WHERE status IN ('issued','partial','overdue')").b;
  const al = alerts(8), rd = radar(), fin = can(c.user!.role, 'fin:read');
  return {
    range, dept: dept ?? 'all', departments: all('SELECT DISTINCT department FROM wards ORDER BY department').map((w: any) => w.department),
    kpis: { admitted: adm, ed_active: ed.length, ed_waiting: ed.filter((e: any) => ['waiting', 'triaged'].includes(e.status)).length, occupancy_pct: beds.occupancy_pct, beds_available: beds.available, beds_total: beds.total, icu_occupied: beds.icu_occupied, icu_total: beds.icu_total, icu_pct: beds.icu_total ? Math.round((beds.icu_occupied / beds.icu_total) * 100) : 0, theatres_available: get<any>("SELECT COUNT(*) n FROM theatres WHERE status='available'").n, theatres_total: get<any>('SELECT COUNT(*) n FROM theatres').n, staff_on_duty: sd.onDutyNow.length, staff_rostered_today: sd.rostered.length, staff_total: sd.total, critical_alerts: al.filter((a) => a.severity === 'critical').length, revenue_30d: fin ? monthRev : null, outstanding_balances: fin ? Math.round(outstanding) : null },
    series: m.map((x: any) => ({ date: x.date, admissions: x.admissions, discharges: x.discharges, ed_visits: x.ed_visits, occupancy: x.occupancy, revenue: fin ? x.revenue : null, expenses: fin ? x.expenses : null })),
    flow, departments_perf: depts, alerts: al, bottlenecks: rd.risks.slice(0, 4),
    demand: { admissions: forecast(metricSeries('admissions'), 7), ed_visits: forecast(metricSeries('ed_visits'), 7), occupancy: forecast(metricSeries('occupancy'), 7) },
    note: 'Demonstration data — projections are statistical (weekday seasonality + trend) on synthetic history.',
  };
});

// ---------------- Hospital Digital Twin ----------------
const parseMapping = (raw: unknown) => {
  if (typeof raw !== 'string' || !raw) return {};
  try { const j = JSON.parse(raw); return j && typeof j === 'object' ? j : {}; } catch { return {}; }
};
const formatRenderMeta = (r: any) => r ? ({ ...r, mapping: parseMapping(r.mapping_json), mapping_json: undefined }) : null;
const TWIN_META_COLS = 'id, label, filename, kind, mime, mode, opacity, scale, offset_x, offset_y, offset_z, rotation_deg, target_floor, mapping_json, size_bytes, sha256, active, uploaded_by, created_at';
const mappingSchema = z.object({
  zones: z.record(z.string().max(64), z.object({
    floor: z.number().int().min(1).max(4).optional(),
    x: z.number().min(-12).max(12).optional(),
    z: z.number().min(-8).max(8).optional(),
    scale: z.number().min(0.4).max(2).optional(),
  })).optional(),
}).optional();

GET('/api/twin', 'twin:view', (c) => {
  audit(c.actor(), 'twin.view', 'twin', null);
  const wards = all('SELECT * FROM wards ORDER BY floor, id').map((w: any) => ({ ...w, beds: all('SELECT b.id, b.label, b.status, b.isolation, b.patient_id FROM beds b WHERE b.ward_id=? ORDER BY b.id', w.id).map((b: any) => { const v = b.patient_id ? get('SELECT * FROM vitals WHERE patient_id=? ORDER BY recorded_at DESC LIMIT 1', b.patient_id) : null; return { id: b.id, label: b.label, status: b.status, isolation: !!b.isolation, risk: v ? news2(v).level : null }; }) }));
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const moves = [
    ...all("SELECT a.ward_id to_ward, a.admitted_at ts FROM admissions a WHERE a.source='ed' AND a.admitted_at>=?", since).map((a: any) => ({ from: 'ED', to: a.to_ward, ts: a.ts, kind: 'admission' })),
    ...all('SELECT t.at ts, b1.ward_id from_ward, b2.ward_id to_ward FROM transfers t JOIN beds b1 ON b1.id=t.from_bed JOIN beds b2 ON b2.id=t.to_bed WHERE t.at>=?', since).map((t: any) => ({ from: t.from_ward, to: t.to_ward, ts: t.ts, kind: 'transfer' })),
  ];
  const activeRender = formatRenderMeta(get(`SELECT ${TWIN_META_COLS} FROM twin_renders WHERE active=1 ORDER BY id DESC LIMIT 1`));
  return { wards, ed_rooms: all('SELECT id, name, type, visit_id FROM ed_rooms'), ed_waiting: get<any>("SELECT COUNT(*) n FROM ed_visits WHERE status IN ('waiting','triaged')").n, theatres: all('SELECT id, name, status, procedure_name, ends_at FROM theatres'), ambulances: all("SELECT id, callsign, eta_min, esi_est FROM ambulances WHERE status='en_route'"), moves, awaiting: get<any>("SELECT COUNT(*) n FROM ed_visits WHERE status='awaiting_admission'").n, active_render: activeRender };
});

GET('/api/twin/renders', 'twin:view', () => ({
  renders: all(`SELECT ${TWIN_META_COLS} FROM twin_renders ORDER BY active DESC, id DESC LIMIT 25`).map(formatRenderMeta),
}));

GET('/api/twin/render', 'twin:view', (c) => {
  const id = c.query.id ? Number(c.query.id) : 0;
  if (c.query.id && (!Number.isInteger(id) || id < 1)) throw new HttpError(400, 'bad_id', 'Invalid render id');
  const r = id ? get('SELECT * FROM twin_renders WHERE id=?', id) : get('SELECT * FROM twin_renders WHERE active=1 ORDER BY id DESC LIMIT 1');
  if (!r) return { render: null };
  return { render: formatRenderMeta(r) };
});

route('POST', '/api/twin/render', { perm: 'twin:admin', maxBody: 12_000_000 }, (c) => {
  const b = c.parse(z.object({
    label: z.string().trim().min(2).max(100),
    filename: z.string().trim().min(3).max(140),
    mime: z.string().trim().max(80).default('application/octet-stream'),
    mode: z.enum(['backdrop', 'overlay', 'focus']).default('backdrop'),
    opacity: z.number().min(0.15).max(1).default(0.85),
    scale: z.number().min(0.3).max(3).default(1),
    offset_x: z.number().min(-15).max(15).default(0),
    offset_y: z.number().min(-10).max(10).default(0),
    offset_z: z.number().min(-15).max(15).default(0),
    rotation_deg: z.number().min(-180).max(180).default(0),
    target_floor: z.number().int().min(0).max(4).default(0),
    mapping: mappingSchema,
    data_base64: z.string().min(8).max(11_500_000),
  }));
  const ext = (b.filename.split('.').pop() || '').toLowerCase();
  const kind = ['png', 'jpg', 'jpeg', 'webp'].includes(ext) ? 'image' : ext === 'obj' ? 'obj' : ext === 'stl' ? 'stl' : ext === 'gltf' ? 'gltf' : ext === 'glb' ? 'glb' : null;
  if (!kind) throw new HttpError(422, 'unsupported_format', 'Upload a 3D hyper-render (.png, .jpg, .webp, .obj, .stl, .gltf, or .glb)');
  const cleanB64 = b.data_base64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(cleanB64)) throw new HttpError(422, 'invalid_encoding', 'Render payload must be valid base64 data');
  const buf = Buffer.from(cleanB64, 'base64');
  if (!buf.length || buf.length > 8_500_000) throw new HttpError(422, 'invalid_size', 'Render asset must be non-empty and under 8.5 MB');
  if (kind === 'gltf') {
    let gltfJson: any;
    try { gltfJson = JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(422, 'invalid_gltf', 'Invalid .gltf JSON file'); }
    const hasExtBuf = Array.isArray(gltfJson?.buffers) && gltfJson.buffers.some((x: any) => typeof x?.uri === 'string' && !x.uri.startsWith('data:'));
    if (hasExtBuf) throw new HttpError(422, 'external_gltf_buffer', 'This .gltf references an external .bin file. Export as embedded .gltf or self-contained .glb');
  }
  if (kind === 'glb' && (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'glTF')) {
    throw new HttpError(422, 'invalid_glb', 'Invalid binary .glb header');
  }
  const safeMime = kind === 'image'
    ? (ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg')
    : ext === 'gltf' ? 'model/gltf+json' : ext === 'glb' ? 'model/gltf-binary' : 'text/plain';
  const id = tx(() => {
    run('UPDATE twin_renders SET active=0');
    return insert('twin_renders', {
      label: b.label,
      filename: b.filename,
      kind,
      mime: safeMime,
      mode: b.mode,
      opacity: b.opacity,
      scale: b.scale,
      offset_x: b.offset_x,
      offset_y: b.offset_y,
      offset_z: b.offset_z,
      rotation_deg: b.rotation_deg,
      target_floor: b.target_floor,
      mapping_json: JSON.stringify(b.mapping ?? {}),
      size_bytes: buf.length,
      sha256: sha256(cleanB64),
      data_base64: cleanB64,
      active: 1,
      uploaded_by: c.user!.name,
      created_at: now(),
    });
  });
  audit(c.actor(), 'twin.render.upload', 'twin_render', id, 'ok', `kind=${kind};bytes=${buf.length}`);
  return { id, kind, size_bytes: buf.length };
});

PATCH('/api/twin/render/:id', 'twin:admin', (c) => {
  const id = Number(c.params.id);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'bad_id', 'Invalid render id');
  const r = get('SELECT id FROM twin_renders WHERE id=?', id);
  if (!r) throw new HttpError(404, 'not_found');
  const b = c.parse(z.object({
    active: z.boolean().optional(),
    mode: z.enum(['backdrop', 'overlay', 'focus']).optional(),
    opacity: z.number().min(0.15).max(1).optional(),
    scale: z.number().min(0.3).max(3).optional(),
    offset_x: z.number().min(-15).max(15).optional(),
    offset_y: z.number().min(-10).max(10).optional(),
    offset_z: z.number().min(-15).max(15).optional(),
    rotation_deg: z.number().min(-180).max(180).optional(),
    target_floor: z.number().int().min(0).max(4).optional(),
    mapping: mappingSchema,
    label: z.string().trim().min(2).max(100).optional(),
  }));
  tx(() => {
    if (b.active === true) run('UPDATE twin_renders SET active=0');
    const row: Record<string, any> = {};
    if (b.active !== undefined) row.active = b.active ? 1 : 0;
    if (b.mode !== undefined) row.mode = b.mode;
    if (b.opacity !== undefined) row.opacity = b.opacity;
    if (b.scale !== undefined) row.scale = b.scale;
    if (b.offset_x !== undefined) row.offset_x = b.offset_x;
    if (b.offset_y !== undefined) row.offset_y = b.offset_y;
    if (b.offset_z !== undefined) row.offset_z = b.offset_z;
    if (b.rotation_deg !== undefined) row.rotation_deg = b.rotation_deg;
    if (b.target_floor !== undefined) row.target_floor = b.target_floor;
    if (b.mapping !== undefined) row.mapping_json = JSON.stringify(b.mapping);
    if (b.label !== undefined) row.label = b.label;
    update('twin_renders', id, row);
  });
  audit(c.actor(), 'twin.render.update', 'twin_render', id);
  return { ok: true };
});

DELETE('/api/twin/render/:id', 'twin:admin', (c) => {
  const id = Number(c.params.id);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'bad_id', 'Invalid render id');
  const r = get('SELECT id FROM twin_renders WHERE id=?', id);
  if (!r) throw new HttpError(404, 'not_found');
  run('DELETE FROM twin_renders WHERE id=?', id);
  audit(c.actor(), 'twin.render.delete', 'twin_render', id);
  return { ok: true };
});

// ---------------- Analytics ----------------
GET('/api/analytics', 'analytics:view', (c) => {
  const range = [30, 60, 90].includes(Number(c.query.range)) ? Number(c.query.range) : 60; audit(c.actor(), 'analytics.view', 'analytics', null);
  const m = all('SELECT * FROM metrics_daily ORDER BY date DESC LIMIT ?', range).reverse();
  const dowAvg = Array.from({ length: 7 }, (_, d) => { const xs = m.filter((x: any) => new Date(x.date + 'T00:00:00Z').getUTCDay() === d); return Math.round(xs.reduce((s: number, x: any) => s + x.ed_visits, 0) / (xs.length || 1)); });
  const startDate = m[0]?.date ?? '1970-01-01';
  const pharm = all('SELECT drug_class, SUM(units) u FROM pharmacy_usage WHERE date >= ? GROUP BY drug_class ORDER BY u DESC LIMIT 8', startDate).map((r: any) => ({ drug_class: r.drug_class, units: r.u, prev: get<any>('SELECT SUM(units) u FROM pharmacy_usage WHERE drug_class=? AND date >= date(?, ?) AND date < ?', r.drug_class, startDate, `-${range} days`, startDate)?.u ?? 0 }));
  const lab = all("SELECT priority, ROUND(AVG((julianday(resulted_at)-julianday(ordered_at))*1440)) tat, COUNT(*) n FROM lab_orders WHERE resulted_at IS NOT NULL GROUP BY priority");
  const dtd = all('SELECT arrived_at, seen_at FROM ed_visits WHERE seen_at IS NOT NULL').map((v: any) => (new Date(v.seen_at).getTime() - new Date(v.arrived_at).getTime()) / 60000).sort((a: number, b: number) => a - b);
  const claims = get<any>("SELECT SUM(status IN ('approved','paid')) ok, COUNT(*) n FROM claims WHERE status<>'draft'");
  return {
    range, series: m,
    forecasts: { admissions: forecast(metricSeries('admissions'), 14), ed_visits: forecast(metricSeries('ed_visits'), 14), bed_demand: forecast(metricSeries('occupancy'), 14), revenue: forecast(metricSeries('revenue'), 14) },
    ed_by_weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => ({ day: d, visits: dowAvg[i] })),
    pharmacy: pharm, staff_workload: all("SELECT department, ROUND(AVG(workload_pct)) workload, COUNT(*) staff FROM staff WHERE status='active' GROUP BY department ORDER BY workload DESC"),
    ward_utilisation: all("SELECT w.name, ROUND(100.0*SUM(b.status='occupied')/COUNT(*)) pct FROM wards w JOIN beds b ON b.ward_id=w.id GROUP BY w.id"),
    efficiency: { door_to_doctor_median_min: dtd.length ? Math.round(dtd[Math.floor(dtd.length / 2)]) : null, lab_tat: lab, claim_approval_rate_pct: claims.n ? Math.round((claims.ok / claims.n) * 100) : null, avg_occupancy_pct: Math.round(m.reduce((s: number, x: any) => s + x.occupancy, 0) / (m.length || 1)), overtime_hours: Math.round(m.reduce((s: number, x: any) => s + x.overtime_hours, 0)) },
    note: 'DEMONSTRATION DATA — synthetic history; forecasts are statistical projections, not clinical or financial advice.',
  };
});

GET('/api/analytics/facilities', 'analytics:view', (c) => {
  audit(c.actor(), 'analytics.facilities', 'analytics', null);
  const range = [7, 30, 90].includes(Number(c.query.range)) ? Number(c.query.range) : 30;
  const since = new Date(Date.now() - range * 86400_000).toISOString();

  // Live SQLite baseline counts across campus units/departments
  const apptsAll = all(`SELECT a.status, a.department, a.starts_at FROM appointments a WHERE a.starts_at>=?`, since);
  const waitlistAll = all(`SELECT department, priority FROM waiting_list`);
  const edAll = all(`SELECT status, esi, arrived_at, seen_at, complaint FROM ed_visits`);
  const wardsAll = all(`SELECT w.id, w.name, w.department, w.type, (SELECT COUNT(*) FROM beds b WHERE b.ward_id=w.id) total_beds, (SELECT COUNT(*) FROM beds b WHERE b.ward_id=w.id AND b.status='occupied') occ_beds FROM wards w`);

  const dtdMins = (rows: any[]) => {
    const xs = rows.filter((v) => v.seen_at && v.arrived_at).map((v) => Math.max(0, (Date.parse(v.seen_at) - Date.parse(v.arrived_at)) / 60000)).sort((a, b) => a - b);
    return xs.length ? Math.round(xs[Math.floor(xs.length / 2)]) : 0;
  };

  // Partition hospital data accurately by wing/department scope + facility registry
  const mchDepts = new Set(['Maternity', 'Obstetrics', 'Paediatrics', 'Pediatrics']);
  const opDepts = new Set(['Outpatient', 'General Medicine', 'Dermatology', 'Ophthalmology', 'Orthopaedics', 'ENT', 'Dental']);

  const mainAppts = apptsAll.filter((a: any) => !mchDepts.has(a.department) && !opDepts.has(a.department));
  const westAppts = apptsAll.filter((a: any) => opDepts.has(a.department));
  const mchAppts = apptsAll.filter((a: any) => mchDepts.has(a.department));

  const mainWards = wardsAll.filter((w: any) => !mchDepts.has(w.department));
  const mchWards = wardsAll.filter((w: any) => mchDepts.has(w.department));

  const mchEd = edAll.filter((e: any) => /pregnan|birth|paed|child|infant|labour/i.test(e.complaint || ''));
  const westEd = edAll.filter((e: any) => (e.esi ?? 3) >= 4);
  const mainEd = edAll.filter((e: any) => !mchEd.includes(e) && !westEd.includes(e));

  const summarize = (
    code: string, name: string, branch: string, mflCode: string, tier: string,
    appts: any[], eds: any[], wards: any[], waitDepts: (d: string) => boolean,
  ) => {
    const totBeds = wards.reduce((s, w) => s + w.total_beds, 0);
    const occBeds = wards.reduce((s, w) => s + w.occ_beds, 0);
    const edActive = eds.filter((e) => !['discharged', 'admitted'].includes(e.status));
    return {
      code,
      name,
      branch,
      mfl_code: mflCode,
      tier,
      outpatient_total: appts.length,
      outpatient_completed: appts.filter((a) => a.status === 'completed').length,
      outpatient_checked_in: appts.filter((a) => a.status === 'checked_in').length,
      outpatient_waitlist: waitlistAll.filter((w: any) => waitDepts(w.department)).length,
      ed_visits: eds.length,
      ed_active: edActive.length,
      ed_waiting: edActive.filter((e) => ['waiting', 'triaged'].includes(e.status)).length,
      ed_high_acuity: eds.filter((e) => e.esi && e.esi <= 2).length,
      ed_door_to_doc_min: dtdMins(eds),
      beds_total: totBeds,
      beds_occupied: occBeds,
      occupancy_pct: totBeds ? Math.round((occBeds / totBeds) * 100) : 0,
    };
  };

  const branches = [
    summarize('AURELIA-MAIN', 'Aurelia Flagship Referral Hospital', 'Main Campus', 'MFL-13084', 'Level 5 · Referral', mainAppts, mainEd, mainWards, (d) => !mchDepts.has(d) && !opDepts.has(d)),
    summarize('AURELIA-WEST', 'Aurelia Westlands Outpatient & Day Surgery', 'Outpatient Annex', 'MFL-18421', 'Level 4 · Day Surgery', westAppts, westEd, [], (d) => opDepts.has(d)),
    summarize('AURELIA-MCH', 'Aurelia Maternal & Child Wing', 'Maternal & Child Wing', 'MFL-15209', 'Level 4 · Specialist', mchAppts, mchEd, mchWards, (d) => mchDepts.has(d)),
  ];

  const totals = {
    outpatient_total: apptsAll.length,
    outpatient_completed: apptsAll.filter((a: any) => a.status === 'completed').length,
    ed_visits: edAll.length,
    ed_active: edAll.filter((e: any) => !['discharged', 'admitted'].includes(e.status)).length,
    ed_door_to_doc_min: dtdMins(edAll),
    waitlist_total: waitlistAll.length,
  };

  return {
    range,
    totals,
    branches,
    by_department: all(`SELECT department, COUNT(*) total, SUM(status='completed') completed, SUM(status='checked_in') checked_in FROM appointments WHERE starts_at>=? GROUP BY department ORDER BY total DESC`, since),
    note: 'Branch breakdown partitions live SQLite hospital records by clinical service line and facility code (single-node database).',
  };
});
export { alerts, bedStats, staffToday, radar };
void z;
