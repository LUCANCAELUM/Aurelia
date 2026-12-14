import { z } from 'zod';
import { GET, POST, HttpError } from '../http.ts';
import { all, get, now } from '../db.ts';
import { audit } from '../audit.ts';
import { can, type Perm } from '../rbac.ts';
import { int, patientOr404, minutesSince } from '../lib.ts';
import { AI_LABEL, patientContext, summarize, risks, checks, suggestions, noteDraft, dischargeDraft } from '../ai.ts';
import { config } from '../config.ts';
import { alerts, bedStats, staffToday } from './insights.ts';

GET('/api/ai/patient/:id', 'ai:clinical', (c) => {
  const id = int(c.params.id); patientOr404(id); audit(c.actor(), 'ai.clinical', 'patient', id, 'ok', 'summary');
  const x = patientContext(id);
  return { verified: { note: 'Verified clinical information comes from the signed/recorded chart (conditions, allergies, medications, results).', conditions: x.conditions, allergies: x.allergies, medications: x.meds.map((m: any) => ({ drug: m.drug, dose: m.dose, status: m.status })) }, ai: { ...AI_LABEL, summary: summarize(x), risks: risks(x), checks: checks(x), suggestions: suggestions(x) }, mode: config.aiProvider };
});
POST('/api/ai/patient/:id/draft', 'ai:clinical', (c) => {
  const id = int(c.params.id); patientOr404(id); const b = c.parse(z.object({ type: z.enum(['progress', 'consult', 'discharge']) }));
  audit(c.actor(), 'ai.draft', 'patient', id, 'ok', b.type); const x = patientContext(id);
  return { ...AI_LABEL, kind: b.type, ...(b.type === 'discharge' ? dischargeDraft(x) : noteDraft(x, b.type)) };
});

// ---------- AURELIA INTELLIGENCE assistant (permission-gated, demo mode) ----------
type Table = { columns: string[]; rows: (string | number)[][] };
interface Answer { answer: string; table?: Table; actions?: { label: string; route: string }[] }
interface Intent { id: string; match: RegExp; perms: Perm[]; run: (q: string) => Answer }
const INTENTS: Intent[] = [
  { id: 'discharge', match: /discharge/, perms: ['discharge:rw', 'beds:read'], run: () => {
    const r = all("SELECT p.first_name||' '||p.last_name n, p.mrn, w.name w, a.status s FROM admissions a JOIN patients p ON p.id=a.patient_id LEFT JOIN wards w ON w.id=a.ward_id WHERE a.status='pending_discharge' ORDER BY w.name");
    return { answer: r.length ? `${r.length} patient(s) are awaiting discharge.` : 'No patients are currently awaiting discharge.', table: r.length ? { columns: ['Patient', 'MRN', 'Ward'], rows: r.map((x: any) => [x.n, x.mrn, x.w]) } : undefined, actions: [{ label: 'Open Discharge Orchestrator', route: 'discharge' }] }; } },
  { id: 'capacity', match: /capacity|occupan|full|wards?\b|beds?\b/, perms: ['beds:read', 'dashboard:view'], run: (q) => {
    const rows = all("SELECT w.name, COUNT(*) cap, SUM(b.status='occupied') occ, SUM(b.status='available') free FROM wards w JOIN beds b ON b.ward_id=w.id GROUP BY w.id").map((w: any) => ({ ...w, pct: w.cap ? Math.round((w.occ / w.cap) * 100) : 0 })).sort((a: any, b: any) => b.pct - a.pct);
    const hot = rows.filter((w: any) => w.pct >= 80), list = /approach|near|full|capacity/.test(q) ? hot : rows;
    return { answer: hot.length ? `${hot.length} ward(s) are at or above 80% occupancy: ${hot.map((w: any) => `${w.name} (${w.pct}%)`).join(', ')}.` : 'No ward is above 80% occupancy.', table: { columns: ['Ward', 'Occupied', 'Free', '%'], rows: list.map((w: any) => [w.name, `${w.occ}/${w.cap}`, w.free, `${w.pct}%`]) }, actions: [{ label: 'Open Beds & Wards', route: 'beds' }] }; } },
  { id: 'ed', match: /emergency|\bed\b|a&e|triage|ambulance/, perms: ['ed:read'], run: () => {
    const v = all("SELECT status, esi FROM ed_visits WHERE status NOT IN ('discharged','admitted')"), by = (s: string) => v.filter((x: any) => x.status === s).length, last = get<any>('SELECT COUNT(*) n FROM ed_visits WHERE arrived_at>?', new Date(Date.now() - 86400000).toISOString()).n, amb = get<any>("SELECT COUNT(*) n FROM ambulances WHERE status='en_route'").n;
    return { answer: `ED today: ${v.length} active patients (${by('waiting')} waiting, ${by('triaged')} triaged, ${by('in_treatment')} in treatment, ${by('awaiting_admission')} awaiting admission). ${last} arrivals in the last 24 h; ${amb} ambulance(s) en route; ${v.filter((x: any) => x.esi && x.esi <= 2).length} high-acuity (ESI 1–2).`, table: { columns: ['Status', 'Patients'], rows: ['waiting', 'triaged', 'in_treatment', 'awaiting_admission'].map((s) => [s.replace('_', ' '), by(s)]) }, actions: [{ label: 'Open Emergency Department', route: 'emergency' }] }; } },
  { id: 'lab', match: /lab|result|specimen|sample/, perms: ['lab:read'], run: () => {
    const r = all("SELECT l.test_name, l.status, l.priority, p.mrn, l.flag, l.critical_ack_at FROM lab_orders l JOIN patients p ON p.id=l.patient_id WHERE l.status<>'verified' ORDER BY l.priority='stat' DESC, l.ordered_at LIMIT 15"), n = get<any>("SELECT COUNT(*) n FROM lab_orders WHERE status<>'verified'").n;
    return { answer: `${n} laboratory result(s) are outstanding (not yet verified); showing the 15 most urgent.`, table: { columns: ['Test', 'Status', 'Priority', 'MRN', 'Flag'], rows: r.map((l: any) => [l.test_name, l.status, l.priority, l.mrn, l.flag && l.flag !== 'N' ? l.flag + (l.critical_ack_at ? '' : ' ⚠') : '—']) }, actions: [{ label: 'Open Laboratory', route: 'lab' }] }; } },
  { id: 'expiry', match: /expir/, perms: ['pharm:read'], run: () => {
    const r = all("SELECT name, stock, unit, expiry_date, CAST(julianday(expiry_date)-julianday('now') AS INTEGER) d FROM drugs WHERE expiry_date <= date('now','+60 days') ORDER BY expiry_date");
    return { answer: r.length ? `${r.length} pharmacy line(s) are expired or expire within 60 days.` : 'No stock expires within 60 days.', table: r.length ? { columns: ['Drug', 'Stock', 'Expiry', 'Days'], rows: r.map((d: any) => [d.name, `${d.stock} ${d.unit}`, d.expiry_date, d.d < 0 ? 'EXPIRED' : d.d]) } : undefined, actions: [{ label: 'Open Pharmacy', route: 'pharmacy' }] }; } },
  { id: 'stock', match: /low stock|stock|reorder|run out|shortage/, perms: ['pharm:read'], run: () => {
    const r = all('SELECT name, stock, unit, daily_use, ROUND(stock/NULLIF(daily_use,0),1) days FROM drugs WHERE stock <= reorder_level ORDER BY stock/NULLIF(daily_use,0) LIMIT 15');
    return { answer: `${r.length} line(s) are at or below their reorder level.`, table: { columns: ['Drug', 'Stock', 'Days cover'], rows: r.map((d: any) => [d.name, `${d.stock} ${d.unit}`, d.days]) }, actions: [{ label: 'Open Pharmacy', route: 'pharmacy' }] }; } },
  { id: 'alerts', match: /critical|alert|urgent|deteriorat/, perms: ['dashboard:view', 'lab:read', 'ed:read'], run: () => {
    const a = alerts(12); return { answer: a.length ? `${a.length} active alert(s); ${a.filter((x) => x.severity === 'critical').length} critical.` : 'No active alerts.', table: { columns: ['Severity', 'Alert', 'Detail'], rows: a.map((x) => [x.severity, x.title, x.detail]) }, actions: [{ label: 'Open Command Center', route: 'command' }] }; } },
  { id: 'finance', match: /revenue|outstanding|balance|billing|unpaid|invoice|claim/, perms: ['fin:read'], run: () => {
    const o = get<any>("SELECT COALESCE(SUM(total-paid),0) b, COUNT(*) n FROM invoices WHERE status IN ('issued','partial','overdue')"), od = get<any>("SELECT COALESCE(SUM(total-paid),0) b, COUNT(*) n FROM invoices WHERE status='overdue'"), pc = get<any>("SELECT COUNT(*) n FROM claims WHERE status IN ('draft','submitted')").n;
    return { answer: `Outstanding balances total ${o.b.toFixed(2)} across ${o.n} invoices; ${od.b.toFixed(2)} (${od.n} invoices) is overdue. ${pc} insurance claim(s) are pending.`, actions: [{ label: 'Open Finance', route: 'finance' }] }; } },
  { id: 'staff', match: /staff|on duty|shift|roster|nurses?\b|doctors?\b/, perms: ['hr:read'], run: () => {
    const s = staffToday(), by: Record<string, number> = {}; for (const x of s.onDutyNow) by[x.role] = (by[x.role] || 0) + 1;
    return { answer: `${s.onDutyNow.length} staff are on duty now (${s.rostered.length} rostered today).`, table: { columns: ['Role', 'On duty'], rows: Object.entries(by) }, actions: [{ label: 'Open Workforce', route: 'workforce' }] }; } },
  { id: 'appointments', match: /appointment|clinic|booking/, perms: ['appt:read'], run: () => {
    const r = all("SELECT department, COUNT(*) n, SUM(status='checked_in') ci FROM appointments WHERE substr(starts_at,1,10)=? AND status NOT IN ('cancelled') GROUP BY department", now().slice(0, 10));
    return { answer: `${r.reduce((s: number, x: any) => s + x.n, 0)} appointment(s) today across ${r.length} departments.`, table: { columns: ['Department', 'Booked', 'Checked in'], rows: r.map((x: any) => [x.department, x.n, x.ci]) }, actions: [{ label: 'Open Appointments', route: 'appointments' }] }; } },
  { id: 'patient', match: /(?:find|search|show|look up|lookup)(?: me)?(?: the)?(?: patient)?\s+(?:named\s+)?([a-zà-ÿ'-]{3,})$/, perms: ['patients:read'], run: (q) => {
    const m = q.match(/([a-zà-ÿ'-]{3,})$/)![1], r = all("SELECT id, first_name||' '||last_name n, mrn, status FROM patients WHERE lower(last_name) LIKE ? OR lower(first_name) LIKE ? LIMIT 8", `%${m}%`, `%${m}%`);
    return { answer: r.length ? `Found ${r.length} patient(s) matching "${m}".` : `No patients match "${m}".`, table: r.length ? { columns: ['Patient', 'MRN', 'Status'], rows: r.map((x: any) => [x.n, x.mrn, x.status]) } : undefined, actions: [{ label: 'Open Patients', route: 'patients' }] }; } },
];
POST('/api/ai/chat', 'assistant:use', (c) => {
  const { query } = c.parse(z.object({ query: z.string().trim().min(2).max(300) })), q = query.toLowerCase();
  const intent = INTENTS.find((i) => i.match.test(q));
  if (!intent) { audit(c.actor(), 'assistant.query', 'assistant', null, 'ok', 'intent=none'); return { mode: config.aiProvider, ...AI_LABEL, answer: 'I can help with: patients awaiting discharge, ward capacity, today\'s ED activity, outstanding lab results, expiring or low pharmacy stock, critical alerts, outstanding balances, staff on duty and appointments. (Demo mode: keyword understanding only.)', intent: 'help' }; }
  // Authorisation is evaluated server-side for the caller's role on EVERY query; data is never fetched when denied.
  if (!intent.perms.some((p) => can(c.user!.role, p))) { audit(c.actor(), 'assistant.denied', 'assistant', null, 'denied', `intent=${intent.id}`); return { mode: config.aiProvider, ...AI_LABEL, intent: intent.id, denied: true, answer: `Your role (${c.user!.role.replace(/_/g, ' ')}) is not permitted to access that information, so I haven't retrieved it.` }; }
  const out = intent.run(q); audit(c.actor(), 'assistant.query', 'assistant', null, 'ok', `intent=${intent.id}`);
  return { mode: config.aiProvider, ...AI_LABEL, intent: intent.id, ...out };
});
void minutesSince; void bedStats; void HttpError;
