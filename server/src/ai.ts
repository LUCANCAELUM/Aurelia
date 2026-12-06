// AURELIA INTELLIGENCE — demonstration engine (no external model). Deterministic, rule-based, fully auditable.
// Every output is labelled AI-GENERATED / unverified. It never diagnoses, prescribes or orders.
// INTEGRATION POINT: implement `LlmProvider` below to route phrasing/summarisation to an external model.
// Send only de-identified context, and keep server-side authorisation exactly as it is in modules/ai.ts.
import { all, get } from './db.ts';
import { news2, ageFrom, interactionsBetween, allergyConflicts } from './knowledge.ts';
import { minutesSince } from './lib.ts';

export interface LlmProvider { name: string; complete(prompt: string): Promise<string> }
export const demoProvider: LlmProvider = { name: 'demo', complete: async (p) => p };

export const AI_LABEL = { label: 'AI-GENERATED SUGGESTION', verified: false, disclaimer: 'Decision support only. Not a diagnosis, prescription or order. A licensed clinician must review and verify before acting.' };

export function patientContext(pid: number) {
  const p = get('SELECT * FROM patients WHERE id=?', pid)!;
  const vit = all('SELECT * FROM vitals WHERE patient_id=? ORDER BY recorded_at DESC LIMIT 6', pid);
  return {
    p, age: ageFrom(p.dob), conditions: all("SELECT * FROM conditions WHERE patient_id=? AND status<>'resolved'", pid), allergies: all('SELECT * FROM allergies WHERE patient_id=?', pid),
    meds: all("SELECT r.*, d.name drug, d.generic, d.class, d.allergy_class FROM prescriptions r JOIN drugs d ON d.id=r.drug_id WHERE r.patient_id=? AND r.status<>'cancelled'", pid),
    vitals: vit, labs: all('SELECT * FROM lab_orders WHERE patient_id=? ORDER BY ordered_at DESC', pid), imaging: all('SELECT * FROM imaging_orders WHERE patient_id=? ORDER BY requested_at DESC', pid),
    adm: get("SELECT a.*, w.name ward, b.label bed FROM admissions a LEFT JOIN wards w ON w.id=a.ward_id LEFT JOIN beds b ON b.id=a.bed_id WHERE a.patient_id=? AND a.status<>'discharged' ORDER BY a.admitted_at DESC LIMIT 1", pid),
    notes: all('SELECT * FROM notes WHERE patient_id=? ORDER BY created_at DESC', pid), tasks: all('SELECT * FROM tasks WHERE patient_id=? AND done=0', pid), edVisits: get<any>('SELECT COUNT(*) n FROM ed_visits WHERE patient_id=? AND arrived_at>?', pid, new Date(Date.now() - 182 * 86400000).toISOString()).n,
  };
}
type Ctx = ReturnType<typeof patientContext>;

export function abnormalLabs(x: Ctx) { return x.labs.filter((l: any) => l.value != null && l.flag && l.flag !== 'N'); }

export function summarize(x: Ctx) {
  const v = x.vitals[0], n = v ? news2(v) : null, ab = abnormalLabs(x).slice(0, 4);
  const sentences = [
    `${x.age}-year-old ${x.p.sex === 'F' ? 'female' : x.p.sex === 'M' ? 'male' : 'patient'}${x.adm ? ` admitted ${Math.max(0, Math.round(minutesSince(x.adm.admitted_at) / 1440))} day(s) ago to ${x.adm.ward} (${x.adm.bed}) with "${x.adm.reason}"` : ' (no active admission)'}.`,
    x.conditions.length ? `Active problems: ${x.conditions.map((c: any) => c.name).join(', ')}.` : 'No active problems recorded.',
    x.allergies.length ? `Allergies: ${x.allergies.map((a: any) => `${a.substance} (${a.severity})`).join(', ')}.` : 'No known allergies recorded.',
    x.meds.length ? `${x.meds.length} medication order(s): ${x.meds.slice(0, 6).map((m: any) => m.drug).join(', ')}.` : 'No medication orders on file.',
    v ? `Latest observations ${Math.round(minutesSince(v.recorded_at) / 6) / 10} h ago: HR ${v.hr}, BP ${v.sbp}/${v.dbp}, RR ${v.rr}, T ${v.temp}°C, SpO₂ ${v.spo2}% — NEWS2 ${n!.score} (${n!.level}).` : 'No observations recorded.',
    ab.length ? `Abnormal results: ${ab.map((l: any) => `${l.test_name} ${l.value} ${l.unit} [${l.flag}]`).join('; ')}.` : 'No abnormal results on file.',
    x.labs.filter((l: any) => l.status !== 'verified').length ? `${x.labs.filter((l: any) => l.status !== 'verified').length} laboratory test(s) not yet verified.` : '',
  ].filter(Boolean);
  return { text: sentences.join(' '), sources: [{ type: 'demographics' }, { type: 'conditions', n: x.conditions.length }, { type: 'allergies', n: x.allergies.length }, { type: 'medications', n: x.meds.length }, { type: 'vitals', n: x.vitals.length }, { type: 'labs', n: x.labs.length }] };
}

export function risks(x: Ctx) {
  const out: { key: string; level: 'high' | 'medium' | 'low' | 'info'; title: string; detail: string }[] = [], v = x.vitals[0];
  if (v) { const n = news2(v); out.push({ key: 'news2', level: n.level === 'high' ? 'high' : n.level === 'medium' ? 'medium' : 'low', title: `NEWS2 ${n.score}`, detail: `${n.response}. Components: ${Object.entries(n.parts).map(([k, s]) => `${k} ${s}`).join(', ')}.` });
    const flags = [v.rr >= 22 && 'RR ≥ 22', v.sbp <= 100 && 'SBP ≤ 100'].filter(Boolean); if (flags.length >= 2) out.push({ key: 'qsofa', level: 'high', title: 'Sepsis screen positive (qSOFA ≥ 2 of 2 measurable)', detail: `${flags.join(' + ')}; mentation not assessed here. Consider local sepsis pathway.` }); }
  const gens = x.meds.filter((m: any) => m.status !== 'cancelled').map((m: any) => m.generic), cls = x.meds.map((m: any) => m.class);
  const inr = x.labs.find((l: any) => l.test_code === 'INR' && l.value != null);
  if (gens.includes('warfarin') && (cls.includes('nsaid') || gens.includes('aspirin') || (inr && inr.value > 3))) out.push({ key: 'bleed', level: 'high', title: 'Elevated bleeding-risk pattern', detail: `Anticoagulant with ${cls.includes('nsaid') ? 'NSAID' : gens.includes('aspirin') ? 'aspirin' : `INR ${inr.value}`}.` });
  const k = x.labs.find((l: any) => l.test_code === 'K' && l.value != null);
  if (k && k.value > 5.1 && (cls.includes('ace inhibitor') || gens.includes('spironolactone') || gens.includes('potassium chloride'))) out.push({ key: 'hyperk', level: k.value > 6 ? 'high' : 'medium', title: 'Hyperkalaemia with potassium-raising medication', detail: `K ${k.value} mmol/L while on ${[cls.includes('ace inhibitor') && 'ACE inhibitor', gens.includes('spironolactone') && 'spironolactone', gens.includes('potassium chloride') && 'potassium'].filter(Boolean).join(' + ')}.` });
  if (x.adm) { const los = minutesSince(x.adm.admitted_at) / 1440, L = los < 1 ? 0 : los < 4 ? Math.round(los) : los < 7 ? 4 : los < 14 ? 5 : 7, A = x.adm.source === 'ed' ? 3 : 0, C = Math.min(5, x.conditions.length * 1.5), E = Math.min(4, x.edVisits), score = Math.round(L + A + C + E);
    out.push({ key: 'readmit', level: score >= 10 ? 'high' : score >= 5 ? 'medium' : 'low', title: `Readmission-risk indicator ${score} (LACE-style)`, detail: 'Heuristic from length of stay, acuity of admission, comorbidity count and recent ED visits. Use to prioritise discharge planning, not for decisions about care.' }); }
  const hrsSince = v ? minutesSince(v.recorded_at) / 60 : 99; if (x.adm && hrsSince > 8) out.push({ key: 'obs', level: 'medium', title: 'Observations overdue', detail: `Last recorded ${Math.round(hrsSince)} h ago.` });
  return out;
}

export function checks(x: Ctx) {
  const out: { type: string; severity: string; note: string }[] = [];
  for (const m of x.meds) for (const a of allergyConflicts(m, x.allergies)) out.push({ type: 'allergy', severity: 'severe', note: `${m.drug} conflicts with documented ${a.substance} allergy` });
  x.meds.forEach((a: any, i: number) => x.meds.slice(i + 1).forEach((b: any) => { for (const it of interactionsBetween(a, b)) out.push({ type: 'interaction', severity: it.severity, note: `${a.generic} + ${b.generic}: ${it.note}` }); }));
  for (const l of abnormalLabs(x).filter((l: any) => l.status === 'resulted' || l.status === 'verified').slice(0, 6)) out.push({ type: 'lab', severity: l.flag.length === 2 ? 'critical' : 'abnormal', note: `${l.test_name} ${l.value} ${l.unit} (${l.flag})${l.flag.length === 2 && !l.critical_ack_at ? ' — critical, not acknowledged' : ''}` });
  return out;
}

export function suggestions(x: Ctx) {
  const s: { text: string; rationale: string }[] = [], r = risks(x);
  const n = r.find((q) => q.key === 'news2'); if (n && n.level !== 'low') s.push({ text: 'Consider urgent clinical review and increase observation frequency per local escalation policy.', rationale: n.title });
  if (r.find((q) => q.key === 'bleed')) s.push({ text: 'Consider reviewing anticoagulant/antiplatelet/NSAID combination and checking INR.', rationale: 'Bleeding-risk pattern detected' });
  if (r.find((q) => q.key === 'hyperk')) s.push({ text: 'Consider repeating potassium and reviewing potassium-raising medicines with pharmacy.', rationale: 'Hyperkalaemia with interacting medication' });
  if (x.notes.some((q: any) => !q.signed && q.kind !== 'nursing')) s.push({ text: 'Unsigned clinical note(s) awaiting signature.', rationale: `${x.notes.filter((q: any) => !q.signed).length} unsigned` });
  if (x.adm?.status === 'pending_discharge') s.push({ text: 'Open the Smart Discharge Orchestrator to clear outstanding steps.', rationale: 'Discharge in progress' });
  if (x.labs.some((l: any) => l.status !== 'verified' && l.priority === 'stat')) s.push({ text: 'STAT laboratory request(s) outstanding — chase specimen status.', rationale: 'Pending STAT tests' });
  return s;
}

export function noteDraft(x: Ctx, kind: string) {
  const v = x.vitals[0], n = v ? news2(v) : null, ab = abnormalLabs(x).slice(0, 5);
  const body = [
    `${kind.toUpperCase()} NOTE — DRAFT (AI-assisted; clinician must review, edit and sign)`, '',
    `Patient: ${x.age}y ${x.p.sex}. ${x.adm ? `Location: ${x.adm.ward}/${x.adm.bed}. Reason for admission: ${x.adm.reason}.` : ''}`,
    `Problems: ${x.conditions.map((c: any) => c.name).join('; ') || 'none recorded'}.`, `Allergies: ${x.allergies.map((a: any) => a.substance).join(', ') || 'NKDA recorded'}.`,
    v ? `Observations: HR ${v.hr}, BP ${v.sbp}/${v.dbp}, RR ${v.rr}, T ${v.temp}, SpO₂ ${v.spo2}% (NEWS2 ${n!.score}).` : 'Observations: not recorded.',
    `Results: ${ab.map((l: any) => `${l.test_name} ${l.value} ${l.unit}`).join('; ') || 'no abnormal results'}.`, `Current medication: ${x.meds.map((m: any) => `${m.drug} ${m.dose}`).join('; ') || 'none'}.`, '',
    'Assessment: [CLINICIAN TO COMPLETE]', 'Plan: [CLINICIAN TO COMPLETE]',
  ].join('\n');
  return { body };
}
export function dischargeDraft(x: Ctx) {
  const body = [
    'DISCHARGE SUMMARY — DRAFT (AI-assisted; clinician must review, edit and sign)', '',
    `Admission: ${x.adm ? `${x.adm.admitted_at.slice(0, 10)} — ${x.adm.reason} (${x.adm.ward})` : 'n/a'}`, `Diagnoses: ${x.conditions.map((c: any) => c.name).join('; ') || '[to complete]'}`,
    `Allergies: ${x.allergies.map((a: any) => `${a.substance} (${a.reaction ?? ''})`).join(', ') || 'none recorded'}`, `Medication on discharge (requires reconciliation): ${x.meds.filter((m: any) => m.status !== 'cancelled').map((m: any) => `${m.drug} ${m.dose} ${m.frequency ?? ''}`).join('; ') || 'none'}`,
    `Key results: ${abnormalLabs(x).slice(0, 5).map((l: any) => `${l.test_name} ${l.value} ${l.unit}`).join('; ') || 'none abnormal'}`, 'Condition at discharge: [CLINICIAN TO COMPLETE]', 'Follow-up: [CLINICIAN TO COMPLETE]', 'Advice to patient: [CLINICIAN TO COMPLETE]',
  ].join('\n');
  return { body };
}
