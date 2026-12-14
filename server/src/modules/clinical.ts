import { z } from 'zod';
import { GET, POST, HttpError } from '../http.ts';
import { all, get, run, insert, update, now, tx } from '../db.ts';
import { audit } from '../audit.ts';
import { can } from '../rbac.ts';
import { int, like, patientOr404, minutesSince } from '../lib.ts';
import { LAB_CATALOG, labTest, flagFor, interactionsBetween, allergyConflicts, type DrugLite } from '../knowledge.ts';
import { config } from '../config.ts';

// ======================= Laboratory =======================
const LAB_FLOW = ['ordered', 'collected', 'received', 'analysed', 'resulted', 'verified'];
const TAT_TARGET: Record<string, number> = { stat: 60, urgent: 120, routine: 360 };
GET('/api/lab/catalog', 'lab:read', () => ({ tests: LAB_CATALOG }));
GET('/api/lab/orders', 'lab:read', (c) => {
  const st = c.query.status || '', q = (c.query.q || '').trim();
  const rows = all(`SELECT l.*, p.first_name||' '||p.last_name patient, p.mrn FROM lab_orders l JOIN patients p ON p.id=l.patient_id
    WHERE (?='' OR l.status=?) AND (?='' OR l.barcode LIKE ? ESCAPE '\\' OR p.last_name LIKE ? ESCAPE '\\' OR l.test_name LIKE ? ESCAPE '\\')
    ORDER BY (l.flag IN ('LL','HH') AND l.critical_ack_at IS NULL) DESC, l.priority='stat' DESC, l.ordered_at DESC LIMIT 250`, st, st, q, like(q), like(q), like(q)).map((l: any) => ({ ...l, critical: l.flag === 'LL' || l.flag === 'HH', critical_unacked: (l.flag === 'LL' || l.flag === 'HH') && !l.critical_ack_at, age_min: minutesSince(l.ordered_at), overdue: !l.verified_at && minutesSince(l.ordered_at) > (TAT_TARGET[l.priority] ?? 360) }));
  const counts: Record<string, number> = {}; for (const s of LAB_FLOW) counts[s] = get<any>('SELECT COUNT(*) n FROM lab_orders WHERE status=?', s).n;
  return { orders: rows, counts, tat_target: TAT_TARGET };
});
POST('/api/lab/orders', 'lab:order', (c) => {
  const b = c.parse(z.object({ patient_id: z.number().int(), test_code: z.string().max(10), priority: z.enum(['routine', 'urgent', 'stat']).default('routine') }));
  patientOr404(b.patient_id); const t = labTest(b.test_code); if (!t) throw new HttpError(422, 'unknown_test');
  const parsed = Number((get<any>('SELECT MAX(barcode) b FROM lab_orders')?.b || 'AUL00100000').slice(3));
  const n = (Number.isFinite(parsed) ? parsed : 100000) + 1;
  const id = insert('lab_orders', { patient_id: b.patient_id, test_code: t.code, test_name: t.name, priority: b.priority, status: 'ordered', barcode: `AUL${String(n).padStart(8, '0')}`, ordered_by: c.user!.name, ordered_at: now(), unit: t.unit, ref_low: t.low, ref_high: t.high });
  audit(c.actor(), 'lab.order', 'patient', b.patient_id, 'ok', `lab=${id}`); return { id, barcode: `AUL${String(n).padStart(8, '0')}` };
});
POST('/api/lab/orders/:id/advance', 'lab:process', (c) => {
  const o = get('SELECT * FROM lab_orders WHERE id=?', int(c.params.id)); if (!o) throw new HttpError(404, 'not_found');
  const b = c.parse(z.object({ barcode: z.string().max(20) }));
  if (b.barcode.trim().toUpperCase() !== o.barcode) { audit(c.actor(), 'lab.barcode_mismatch', 'patient', o.patient_id, 'denied', `lab=${o.id}`); throw new HttpError(409, 'barcode_mismatch', 'Scanned barcode does not match this specimen'); }
  const next = LAB_FLOW[LAB_FLOW.indexOf(o.status) + 1]; if (!['collected', 'received', 'analysed'].includes(next)) throw new HttpError(409, 'invalid_transition', `Cannot advance from ${o.status}`);
  update('lab_orders', o.id, { status: next, [`${next === 'analysed' ? 'received' : next}_at`]: next === 'analysed' ? o.received_at : now() });
  audit(c.actor(), 'lab.sample', 'patient', o.patient_id, 'ok', `lab=${o.id};to=${next}`); return { status: next };
});
POST('/api/lab/orders/:id/result', 'lab:process', (c) => {
  const o = get('SELECT * FROM lab_orders WHERE id=?', int(c.params.id)); if (!o) throw new HttpError(404, 'not_found');
  if (!['received', 'analysed'].includes(o.status)) throw new HttpError(409, 'invalid_transition', 'Specimen must be received before result entry');
  const b = c.parse(z.object({ value: z.number().finite().min(-1000).max(100000), comment: z.string().max(300).optional() }));
  const t = labTest(o.test_code); if (!t) throw new HttpError(422, 'unknown_test', `Unknown lab test code ${o.test_code}`);
  const flag = flagFor(t, b.value);
  update('lab_orders', o.id, { value: b.value, flag, status: 'resulted', resulted_at: now(), comment: b.comment ?? null });
  if (flag === 'LL' || flag === 'HH') insert('tasks', { patient_id: o.patient_id, text: `CRITICAL RESULT ${o.test_name} ${b.value} ${o.unit} — acknowledge and act`, due_at: now(), priority: 'high', created_by: 'Laboratory' });
  audit(c.actor(), flag === 'LL' || flag === 'HH' ? 'lab.result_critical' : 'lab.result', 'patient', o.patient_id, 'ok', `lab=${o.id};flag=${flag}`); return { flag, critical: flag === 'LL' || flag === 'HH' };
});
POST('/api/lab/orders/:id/verify', 'lab:verify', (c) => {
  const o = get('SELECT * FROM lab_orders WHERE id=?', int(c.params.id)); if (!o || o.status !== 'resulted') throw new HttpError(409, 'invalid_transition', 'Only resulted tests can be verified');
  update('lab_orders', o.id, { status: 'verified', verified_at: now(), verified_by: c.user!.name }); audit(c.actor(), 'lab.verify', 'patient', o.patient_id, 'ok', `lab=${o.id}`); return { ok: true };
});
POST('/api/lab/orders/:id/ack-critical', ['lab:order', 'lab:verify'] as any, (c) => {
  const o = get('SELECT * FROM lab_orders WHERE id=?', int(c.params.id)); if (!o || !['LL', 'HH'].includes(o.flag)) throw new HttpError(409, 'not_critical');
  const b = c.parse(z.object({ note: z.string().trim().min(3).max(200) }));
  update('lab_orders', o.id, { critical_ack_by: c.user!.name, critical_ack_at: now(), comment: `${o.comment ? o.comment + ' | ' : ''}Ack: ${b.note}` });
  run("UPDATE tasks SET done=1 WHERE patient_id=? AND text LIKE 'CRITICAL RESULT%'", o.patient_id);
  audit(c.actor(), 'lab.critical_ack', 'patient', o.patient_id, 'ok', `lab=${o.id}`); return { ok: true };
});
GET('/api/lab/analytics', 'lab:read', () => {
  const byPri = all("SELECT priority, COUNT(*) n, ROUND(AVG((julianday(resulted_at)-julianday(ordered_at))*1440)) avg_tat FROM lab_orders WHERE resulted_at IS NOT NULL GROUP BY priority");
  const byTest = all("SELECT test_name, COUNT(*) n, ROUND(AVG((julianday(resulted_at)-julianday(ordered_at))*1440)) avg_tat, ROUND(100.0*SUM(flag<>'N')/COUNT(*)) abnormal_pct FROM lab_orders WHERE resulted_at IS NOT NULL GROUP BY test_name ORDER BY n DESC");
  return { by_priority: byPri.map((p: any) => ({ ...p, target: TAT_TARGET[p.priority], met: p.avg_tat <= (TAT_TARGET[p.priority] ?? 360) })), by_test: byTest, pending: all("SELECT status, COUNT(*) n FROM lab_orders WHERE status<>'verified' GROUP BY status"), critical_unacked: get<any>("SELECT COUNT(*) n FROM lab_orders WHERE flag IN ('LL','HH') AND critical_ack_at IS NULL AND value IS NOT NULL").n };
});

// ======================= Radiology =======================
GET('/api/radiology/worklist', 'rad:read', (c) => {
  const st = c.query.status || '';
  const rows = all(`SELECT i.*, p.first_name||' '||p.last_name patient, p.mrn FROM imaging_orders i JOIN patients p ON p.id=i.patient_id WHERE (?='' OR i.status=?) ORDER BY (i.critical=1 AND i.critical_ack_at IS NULL) DESC, i.priority='urgent' DESC, i.requested_at DESC LIMIT 200`, st, st);
  const counts: Record<string, number> = {}; for (const s of ['requested', 'scheduled', 'in_progress', 'reported', 'verified']) counts[s] = get<any>('SELECT COUNT(*) n FROM imaging_orders WHERE status=?', s).n;
  return { studies: rows.map((r: any) => ({ ...r, critical_unacked: !!r.critical && !r.critical_ack_at })), counts };
});
POST('/api/radiology/orders', 'rad:order', (c) => {
  const b = c.parse(z.object({ patient_id: z.number().int(), modality: z.enum(['XR', 'CT', 'MRI', 'US']), body_part: z.string().trim().min(2).max(60), priority: z.enum(['routine', 'urgent']).default('routine'), indication: z.string().trim().min(3).max(200) }));
  patientOr404(b.patient_id); const accNum = Number((get<any>('SELECT MAX(accession) a FROM imaging_orders')?.a || 'ACC2026000').slice(3));
  const n = (Number.isFinite(accNum) ? accNum : 2026000) + 1;
  const id = insert('imaging_orders', { ...b, status: 'requested', accession: `ACC${n}`, requested_by: c.user!.name, requested_at: now() }); audit(c.actor(), 'imaging.order', 'patient', b.patient_id, 'ok', `img=${id}`); return { id, accession: `ACC${n}` };
});
const IMG_ALL = ['rad:report', 'rad:order'] as any;
POST('/api/radiology/orders/:id/schedule', IMG_ALL, (c) => {
  const o = get('SELECT * FROM imaging_orders WHERE id=?', int(c.params.id)); if (!o || !['requested', 'scheduled'].includes(o.status)) throw new HttpError(409, 'invalid_transition');
  const b = c.parse(z.object({ scheduled_at: z.string().refine((s) => !isNaN(Date.parse(s)), 'invalid date') }));
  update('imaging_orders', o.id, { status: 'scheduled', scheduled_at: new Date(b.scheduled_at).toISOString(), study_uid: o.study_uid || `2.25.${Date.now()}${Math.floor(Math.random() * 1e6)}` }); audit(c.actor(), 'imaging.schedule', 'patient', o.patient_id, 'ok', `img=${o.id}`); return { ok: true };
});
POST('/api/radiology/orders/:id/start', 'rad:report', (c) => { const o = get('SELECT * FROM imaging_orders WHERE id=?', int(c.params.id)); if (!o || o.status !== 'scheduled') throw new HttpError(409, 'invalid_transition', 'Study must be scheduled'); update('imaging_orders', o.id, { status: 'in_progress' }); return { ok: true }; });
POST('/api/radiology/orders/:id/report', 'rad:report', (c) => {
  const o = get('SELECT * FROM imaging_orders WHERE id=?', int(c.params.id)); if (!o || !['in_progress', 'scheduled'].includes(o.status)) throw new HttpError(409, 'invalid_transition', 'Study must be in progress to report');
  const b = c.parse(z.object({ findings: z.string().trim().min(5).max(4000), impression: z.string().trim().min(3).max(1000), critical: z.boolean().default(false) }));
  update('imaging_orders', o.id, { ...b, critical: b.critical ? 1 : 0, status: 'reported', reported_by: c.user!.name, reported_at: now() });
  if (b.critical) insert('tasks', { patient_id: o.patient_id, text: `CRITICAL IMAGING (${o.modality} ${o.body_part}): ${b.impression.slice(0, 120)}`, due_at: now(), priority: 'high', created_by: 'Radiology' });
  audit(c.actor(), b.critical ? 'imaging.report_critical' : 'imaging.report', 'patient', o.patient_id, 'ok', `img=${o.id}`); return { ok: true };
});
POST('/api/radiology/orders/:id/verify', 'rad:report', (c) => { const o = get('SELECT * FROM imaging_orders WHERE id=?', int(c.params.id)); if (!o || o.status !== 'reported') throw new HttpError(409, 'invalid_transition'); update('imaging_orders', o.id, { status: 'verified' }); audit(c.actor(), 'imaging.verify', 'patient', o.patient_id, 'ok', `img=${o.id}`); return { ok: true }; });
POST('/api/radiology/orders/:id/ack-critical', IMG_ALL, (c) => {
  const o = get('SELECT * FROM imaging_orders WHERE id=?', int(c.params.id)); if (!o || !o.critical) throw new HttpError(409, 'not_critical');
  update('imaging_orders', o.id, { critical_ack_by: c.user!.name, critical_ack_at: now() }); run("UPDATE tasks SET done=1 WHERE patient_id=? AND text LIKE 'CRITICAL IMAGING%'", o.patient_id);
  audit(c.actor(), 'imaging.critical_ack', 'patient', o.patient_id, 'ok', `img=${o.id}`); return { ok: true };
});
GET('/api/radiology/dicom', 'rad:read', () => ({
  status: process.env.PACS_URL ? 'configured (untested)' : 'not configured', ae_title: process.env.DICOM_AE_TITLE || 'AURELIA_RIS', pacs_endpoint: process.env.PACS_URL || null,
  supported_when_connected: ['DICOMweb QIDO-RS/WADO-RS study lookup', 'Modality Worklist (MWL) publication from scheduled orders', 'HL7 ORM/ORU result messaging'],
  ready: ['Accession numbers', 'Study Instance UIDs (2.25.* UID root) assigned at scheduling', 'Modality + body part coding', 'Radiology worklist & critical-result workflow'],
  todo: ['Set PACS_URL and DICOM_AE_TITLE', 'Implement the viewer launch URL for your PACS', 'Network-isolate the DICOM gateway'],
}));

// ======================= Pharmacy =======================
const drugLite = (d: any): DrugLite => d;
export function safetyChecks(patientId: number, drugId: number, excludeRx?: number) {
  const d = get('SELECT * FROM drugs WHERE id=?', drugId); if (!d) throw new HttpError(404, 'drug_not_found');
  const al = all('SELECT * FROM allergies WHERE patient_id=?', patientId);
  const active = all("SELECT d.*, p.id rx FROM prescriptions p JOIN drugs d ON d.id=p.drug_id WHERE p.patient_id=? AND p.status<>'cancelled' AND p.id<>?", patientId, excludeRx ?? 0);
  const warnings: { type: string; severity: string; note: string }[] = [];
  for (const a of allergyConflicts(drugLite(d), al)) warnings.push({ type: 'allergy', severity: a.severity === 'severe' ? 'severe' : 'major', note: `Documented ${a.severity} allergy to ${a.substance}${a.reaction ? ` (${a.reaction})` : ''}` });
  for (const x of active) { if (x.id === d.id) warnings.push({ type: 'duplicate', severity: 'moderate', note: `${d.generic} is already prescribed` }); for (const i of interactionsBetween(drugLite(d), drugLite(x))) warnings.push({ type: 'interaction', severity: i.severity, note: `${d.generic} + ${x.generic}: ${i.note}` }); }
  const lastK = get<any>("SELECT value FROM lab_orders WHERE patient_id=? AND test_code='K' AND value IS NOT NULL ORDER BY resulted_at DESC LIMIT 1", patientId);
  if (lastK && lastK.value > 5.1 && ((['ace inhibitor', 'diuretic'].includes(d.class || '') && d.generic === 'spironolactone') || d.generic === 'potassium chloride')) warnings.push({ type: 'lab', severity: 'major', note: `Latest potassium ${lastK.value} mmol/L is above range` });
  return { drug: d, warnings, requires_override: warnings.some((w) => ['severe', 'major', 'contraindicated'].includes(w.severity)) };
}
const qtyFor = (rx: any) => Math.min(200, ({ 'once daily': 1, 'twice daily': 2, 'three times daily': 3, 'as required': 1 } as any)[rx.frequency] ?? 1) * Math.min(30, rx.duration_days || 1);

GET('/api/pharmacy/inventory', 'pharm:read', () => {
  const recent = (cls: string, from: number, to: number) => get<any>("SELECT SUM(units) u FROM pharmacy_usage WHERE drug_class=? AND date >= date('now', ?) AND date < date('now', ?)", cls, `-${from} days`, `-${to} days`)?.u ?? 0;
  const drugs = all('SELECT * FROM drugs ORDER BY name').map((d: any) => {
    const r = recent(d.class, 14, 0), p = recent(d.class, 28, 14), trend = p ? Math.max(0.6, Math.min(1.6, r / p)) : 1, burn = (d.daily_use || 0) * trend, days = burn > 0 ? d.stock / burn : 999;
    const expMs = d.expiry_date ? Date.parse(d.expiry_date) : NaN;
    const dte = Number.isFinite(expMs) ? Math.floor((expMs - Date.now()) / 86400000) : 999;
    return { ...d, burn_per_day: Math.round(burn * 10) / 10, days_cover: Math.round(days * 10) / 10, predicted_stockout: Number.isFinite(days) && days < 999 ? new Date(Date.now() + days * 86400000).toISOString().slice(0, 10) : null, days_to_expiry: dte, flags: [d.stock <= d.reorder_level ? 'low' : null, dte < 0 ? 'expired' : dte <= 60 ? 'expiring' : null, d.controlled ? 'controlled' : null].filter(Boolean) };
  });
  return { drugs, summary: { low: drugs.filter((d: any) => d.flags.includes('low')).length, expiring: drugs.filter((d: any) => d.flags.includes('expiring')).length, expired: drugs.filter((d: any) => d.flags.includes('expired')).length, lines: drugs.length } };
});
GET('/api/pharmacy/prescriptions', 'pharm:read', (c) => {
  const st = c.query.status || '';
  return { prescriptions: all(`SELECT p.*, d.name drug, d.generic, d.controlled, pt.first_name||' '||pt.last_name patient, pt.mrn FROM prescriptions p JOIN drugs d ON d.id=p.drug_id JOIN patients pt ON pt.id=p.patient_id WHERE (?='' OR p.status=?) ORDER BY CASE p.status WHEN 'pending' THEN 0 WHEN 'verified' THEN 1 ELSE 2 END, p.created_at DESC LIMIT 200`, st, st).map((r: any) => ({ ...r, warnings: JSON.parse(r.warnings || '[]') })) };
});
POST('/api/pharmacy/check', ['pharm:prescribe', 'pharm:verify', 'pharm:read'] as any, (c) => {
  const b = c.parse(z.object({ patient_id: z.number().int(), drug_id: z.number().int() })); patientOr404(b.patient_id);
  const r = safetyChecks(b.patient_id, b.drug_id); return { warnings: r.warnings, requires_override: r.requires_override, source: 'AURELIA demonstration knowledge base — verify with licensed drug database' };
});
POST('/api/pharmacy/prescriptions', 'pharm:prescribe', (c) => {
  const b = c.parse(z.object({ patient_id: z.number().int(), drug_id: z.number().int(), dose: z.string().trim().min(1).max(40), route: z.enum(['oral', 'IV', 'IM', 'SC', 'inhaled', 'topical']).default('oral'), frequency: z.enum(['once daily', 'twice daily', 'three times daily', 'as required']), duration_days: z.number().int().min(1).max(90), override_reason: z.string().trim().min(10).max(300).optional() }));
  patientOr404(b.patient_id); const r = safetyChecks(b.patient_id, b.drug_id);
  if (r.requires_override && !b.override_reason) { audit(c.actor(), 'rx.blocked', 'patient', b.patient_id, 'denied', `drug=${b.drug_id}`); throw new HttpError(409, 'safety_override_required', JSON.stringify(r.warnings)); }
  const id = insert('prescriptions', { patient_id: b.patient_id, drug_id: b.drug_id, dose: b.dose, route: b.route, frequency: b.frequency, duration_days: b.duration_days, status: 'pending', prescriber: c.user!.name, warnings: JSON.stringify(r.warnings), override_reason: b.override_reason ?? null, created_at: now() });
  audit(c.actor(), b.override_reason && r.warnings.length ? 'rx.override' : 'rx.create', 'patient', b.patient_id, 'ok', `rx=${id};warnings=${r.warnings.length}`); return { id, warnings: r.warnings };
});
POST('/api/pharmacy/prescriptions/:id/verify', 'pharm:verify', (c) => {
  const rx = get('SELECT * FROM prescriptions WHERE id=?', int(c.params.id)); if (!rx || rx.status !== 'pending') throw new HttpError(409, 'invalid_transition', 'Only pending prescriptions can be verified');
  const r = safetyChecks(rx.patient_id, rx.drug_id, rx.id);
  if (r.requires_override && !rx.override_reason) throw new HttpError(409, 'safety_override_required', 'New safety warnings and no prescriber override on record — contact prescriber');
  update('prescriptions', rx.id, { status: 'verified', verified_by: c.user!.name, warnings: JSON.stringify(r.warnings) }); audit(c.actor(), 'rx.verify', 'patient', rx.patient_id, 'ok', `rx=${rx.id}`); return { warnings: r.warnings };
});
POST('/api/pharmacy/prescriptions/:id/dispense', 'pharm:dispense', (c) => {
  const rx = get('SELECT * FROM prescriptions WHERE id=?', int(c.params.id)); if (!rx || rx.status !== 'verified') throw new HttpError(409, 'invalid_transition', 'Prescription must be verified first');
  const b = c.parse(z.object({ witness: z.string().trim().max(80).optional() })), d = get('SELECT * FROM drugs WHERE id=?', rx.drug_id);
  if (!d) throw new HttpError(404, 'drug_not_found', 'Drug line no longer exists');
  const qty = qtyFor(rx);
  if (d.controlled && (!b.witness || b.witness.toLowerCase() === c.user!.name.toLowerCase())) throw new HttpError(422, 'witness_required', 'Controlled medication requires an independent witness');
  if (d.expiry_date && d.expiry_date < now().slice(0, 10)) throw new HttpError(409, 'expired_stock', 'Stock line is expired — cannot dispense');
  if (d.stock < qty) throw new HttpError(409, 'insufficient_stock', `Need ${qty}, only ${d.stock} on hand`);
  const finalCheck = safetyChecks(rx.patient_id, rx.drug_id, rx.id); if (finalCheck.warnings.some((w) => w.type === 'allergy') && !rx.override_reason) throw new HttpError(409, 'allergy_conflict', 'Allergy conflict at dispensing — return to prescriber');
  tx(() => { update('drugs', d.id, { stock: d.stock - qty }); update('prescriptions', rx.id, { status: 'dispensed', dispensed_by: c.user!.name, dispensed_at: now() }); insert('dispensing', { prescription_id: rx.id, drug_id: d.id, qty, by_user: c.user!.name, witness: b.witness ?? null, at: now(), controlled: d.controlled }); });
  audit(c.actor(), d.controlled ? 'controlled.dispense' : 'rx.dispense', 'patient', rx.patient_id, 'ok', `rx=${rx.id};drug=${d.id};qty=${qty}${d.controlled ? ';witness=' + b.witness : ''}`); return { qty, stock_left: d.stock - qty };
});
POST('/api/pharmacy/prescriptions/:id/cancel', ['pharm:prescribe', 'pharm:verify'] as any, (c) => {
  const rx = get('SELECT * FROM prescriptions WHERE id=?', int(c.params.id)); if (!rx || rx.status === 'dispensed' || rx.status === 'cancelled') throw new HttpError(409, 'invalid_transition');
  update('prescriptions', rx.id, { status: 'cancelled' }); audit(c.actor(), 'rx.cancel', 'patient', rx.patient_id, 'ok', `rx=${rx.id}`); return { ok: true };
});
POST('/api/pharmacy/inventory/:id/restock', 'pharm:inventory', (c) => {
  const d = get('SELECT * FROM drugs WHERE id=?', int(c.params.id)); if (!d) throw new HttpError(404, 'not_found');
  const b = c.parse(z.object({ qty: z.number().int().min(1).max(100000), batch: z.string().trim().min(2).max(30), expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((x) => x > now().slice(0, 10), 'must be in the future') }));
  update('drugs', d.id, { stock: d.stock + b.qty, batch: b.batch, expiry_date: b.expiry_date }); audit(c.actor(), 'pharmacy.restock', 'drug', d.id, 'ok', `qty=${b.qty}`); return { stock: d.stock + b.qty };
});
GET('/api/pharmacy/controlled-audit', 'pharm:read', () => ({
  entries: all("SELECT x.*, d.name drug, p.mrn FROM dispensing x JOIN drugs d ON d.id=x.drug_id JOIN prescriptions r ON r.id=x.prescription_id JOIN patients p ON p.id=r.patient_id WHERE x.controlled=1 ORDER BY x.at DESC LIMIT 100"),
  balances: all("SELECT d.name, d.stock, COALESCE((SELECT SUM(qty) FROM dispensing WHERE drug_id=d.id AND at>=date('now','-30 days')),0) dispensed_30d FROM drugs d WHERE d.controlled=1"),
}));
GET('/api/pharmacy/reconcile/:patientId', ['pharm:read'] as any, (c) => {
  const pid = int(c.params.patientId); patientOr404(pid);
  const rx = all("SELECT p.*, d.name drug, d.generic, d.class, d.allergy_class FROM prescriptions p JOIN drugs d ON d.id=p.drug_id WHERE p.patient_id=? AND p.status<>'cancelled' ORDER BY p.created_at DESC", pid);
  const al = all('SELECT * FROM allergies WHERE patient_id=?', pid), issues: any[] = [];
  rx.forEach((a: any, i: number) => { for (const x of allergyConflicts(a, al)) issues.push({ type: 'allergy', rx: a.id, note: `${a.drug}: allergy to ${x.substance}` }); rx.slice(i + 1).forEach((b: any) => { if (a.generic === b.generic || (a.class === b.class && !['antibiotic', 'analgesic'].includes(a.class))) issues.push({ type: 'duplication', rx: a.id, note: `${a.drug} and ${b.drug} — possible duplication (${a.class})` }); for (const it of interactionsBetween(a, b)) issues.push({ type: 'interaction', rx: a.id, note: `${a.generic} + ${b.generic}: ${it.note} [${it.severity}]` }); }); });
  return { prescriptions: rx, issues };
});
POST('/api/pharmacy/reconcile/:patientId', ['pharm:verify', 'emr:sign'] as any, (c) => {
  const pid = int(c.params.patientId); patientOr404(pid);
  const b = c.parse(z.object({ decisions: z.array(z.object({ prescription_id: z.number().int(), action: z.enum(['continue', 'stop']) })).min(1).max(50) }));
  tx(() => { for (const d of b.decisions) { const rx = get('SELECT * FROM prescriptions WHERE id=? AND patient_id=?', d.prescription_id, pid); if (!rx) throw new HttpError(404, 'rx_not_found'); update('prescriptions', rx.id, d.action === 'stop' ? { status: 'cancelled', reconciled: 1 } : { reconciled: 1 }); } });
  audit(c.actor(), 'rx.reconcile', 'patient', pid, 'ok', `n=${b.decisions.length}`); return { ok: true };
});
void can; void config;
