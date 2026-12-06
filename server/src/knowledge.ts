// DEMONSTRATION clinical knowledge base. It exists so the safety workflows are real and testable.
// It is NOT a substitute for a licensed drug-interaction / reference-range service — see docs/SECURITY.md
// and docs/STATUS.md for the integration point (server/src/knowledge.ts is the single place to swap).

export interface LabTest { code: string; name: string; unit: string; low: number; high: number; critLow?: number; critHigh?: number; }
export const LAB_CATALOG: LabTest[] = [
  { code: 'HGB', name: 'Haemoglobin', unit: 'g/dL', low: 12, high: 17, critLow: 7, critHigh: 20 },
  { code: 'WBC', name: 'White cell count', unit: '×10⁹/L', low: 4, high: 11, critLow: 2, critHigh: 30 },
  { code: 'PLT', name: 'Platelets', unit: '×10⁹/L', low: 150, high: 400, critLow: 20, critHigh: 1000 },
  { code: 'NA', name: 'Sodium', unit: 'mmol/L', low: 135, high: 145, critLow: 120, critHigh: 160 },
  { code: 'K', name: 'Potassium', unit: 'mmol/L', low: 3.5, high: 5.1, critLow: 2.8, critHigh: 6.2 },
  { code: 'CREA', name: 'Creatinine', unit: 'mg/dL', low: 0.6, high: 1.2, critHigh: 7.4 },
  { code: 'GLU', name: 'Glucose (random)', unit: 'mg/dL', low: 70, high: 140, critLow: 40, critHigh: 500 },
  { code: 'TROP', name: 'Troponin I', unit: 'ng/mL', low: 0, high: 0.04, critHigh: 0.4 },
  { code: 'CRP', name: 'C-reactive protein', unit: 'mg/L', low: 0, high: 5 },
  { code: 'LAC', name: 'Lactate', unit: 'mmol/L', low: 0.5, high: 2, critHigh: 4 },
  { code: 'INR', name: 'INR', unit: 'ratio', low: 0.8, high: 1.2, critHigh: 5 },
  { code: 'ALT', name: 'Alanine aminotransferase', unit: 'U/L', low: 7, high: 56 },
];
export const labTest = (code: string) => LAB_CATALOG.find((t) => t.code === code);
export function flagFor(t: LabTest, v: number): 'N' | 'L' | 'H' | 'LL' | 'HH' {
  if (t.critLow !== undefined && v < t.critLow) return 'LL';
  if (t.critHigh !== undefined && v > t.critHigh) return 'HH';
  return v < t.low ? 'L' : v > t.high ? 'H' : 'N';
}

export type Severity = 'contraindicated' | 'major' | 'moderate';
export interface Interaction { a: string; b: string; severity: Severity; note: string }
// a/b match a drug's lower-case generic name OR its class.
export const INTERACTIONS: Interaction[] = [
  { a: 'warfarin', b: 'nsaid', severity: 'major', note: 'NSAIDs increase bleeding risk with warfarin (GI bleeding, INR effects).' },
  { a: 'warfarin', b: 'aspirin', severity: 'major', note: 'Additive bleeding risk; review indication for dual therapy.' },
  { a: 'warfarin', b: 'clarithromycin', severity: 'major', note: 'Macrolides can raise INR; monitor closely.' },
  { a: 'warfarin', b: 'ciprofloxacin', severity: 'moderate', note: 'Quinolones can potentiate warfarin; monitor INR.' },
  { a: 'warfarin', b: 'amiodarone', severity: 'major', note: 'Amiodarone markedly increases warfarin effect.' },
  { a: 'simvastatin', b: 'clarithromycin', severity: 'contraindicated', note: 'CYP3A4 inhibition raises statin levels — rhabdomyolysis risk.' },
  { a: 'simvastatin', b: 'amlodipine', severity: 'moderate', note: 'Amlodipine raises simvastatin exposure; limit simvastatin dose.' },
  { a: 'sildenafil', b: 'nitrate', severity: 'contraindicated', note: 'Severe hypotension risk with nitrates.' },
  { a: 'ace inhibitor', b: 'spironolactone', severity: 'major', note: 'Risk of hyperkalaemia; monitor potassium and renal function.' },
  { a: 'ace inhibitor', b: 'potassium chloride', severity: 'major', note: 'Risk of hyperkalaemia.' },
  { a: 'spironolactone', b: 'potassium chloride', severity: 'major', note: 'Risk of hyperkalaemia.' },
  { a: 'ace inhibitor', b: 'nsaid', severity: 'moderate', note: 'NSAIDs blunt ACE-inhibitor effect and risk renal injury.' },
  { a: 'ssri', b: 'tramadol', severity: 'major', note: 'Serotonin syndrome and seizure risk.' },
  { a: 'digoxin', b: 'amiodarone', severity: 'major', note: 'Amiodarone raises digoxin levels; reduce dose and monitor.' },
  { a: 'methotrexate', b: 'trimethoprim', severity: 'major', note: 'Additive antifolate effect — bone-marrow suppression.' },
  { a: 'methotrexate', b: 'co-trimoxazole', severity: 'contraindicated', note: 'Severe bone-marrow suppression reported.' },
  { a: 'clopidogrel', b: 'omeprazole', severity: 'moderate', note: 'Omeprazole may reduce clopidogrel activation; consider alternative PPI.' },
  { a: 'opioid', b: 'benzodiazepine', severity: 'major', note: 'Additive respiratory and CNS depression.' },
  { a: 'enoxaparin', b: 'aspirin', severity: 'moderate', note: 'Additive bleeding risk.' },
  { a: 'enoxaparin', b: 'warfarin', severity: 'moderate', note: 'Overlap increases bleeding risk; confirm bridging plan.' },
];

export interface DrugLite { id?: number; name: string; generic: string; class: string | null; allergy_class: string | null }
const keys = (d: DrugLite) => [d.generic.toLowerCase(), (d.class || '').toLowerCase(), (d.allergy_class || '').toLowerCase()].filter(Boolean);
export function interactionsBetween(a: DrugLite, b: DrugLite) {
  const ka = keys(a), kb = keys(b);
  return INTERACTIONS.filter((i) => (ka.includes(i.a) && kb.includes(i.b)) || (ka.includes(i.b) && kb.includes(i.a)));
}
export function allergyConflicts(drug: DrugLite, allergies: { substance: string; severity: string; reaction?: string | null }[]) {
  const k = keys(drug), name = String(drug.name || (drug as any).drug || '').toLowerCase();
  return allergies.filter((al) => {
    const s = al.substance.toLowerCase();
    return k.some((x) => s.includes(x) || x.includes(s)) || name.includes(s) || (s.includes('nsaid') && k.includes('nsaid')) || (s === 'codeine' && k.includes('opioid'));
  });
}

/** NEWS2 (Royal College of Physicians) — scale 1, patient assumed alert / no supplemental O₂ unless provided. */
export function news2(v: { rr?: number | null; spo2?: number | null; sbp?: number | null; hr?: number | null; temp?: number | null }) {
  const band = (x: number | null | undefined, rules: [number, number, number][]) => { if (x == null) return 0; for (const [lo, hi, p] of rules) if (x >= lo && x <= hi) return p; return 0; };
  const parts = {
    rr: band(v.rr, [[0, 8, 3], [9, 11, 1], [12, 20, 0], [21, 24, 2], [25, 99, 3]]),
    spo2: band(v.spo2, [[0, 91, 3], [92, 93, 2], [94, 95, 1], [96, 100, 0]]),
    sbp: band(v.sbp, [[0, 90, 3], [91, 100, 2], [101, 110, 1], [111, 219, 0], [220, 400, 3]]),
    hr: band(v.hr, [[0, 40, 3], [41, 50, 1], [51, 90, 0], [91, 110, 1], [111, 130, 2], [131, 300, 3]]),
    temp: v.temp == null ? 0 : v.temp <= 35 ? 3 : v.temp <= 36 ? 1 : v.temp <= 38 ? 0 : v.temp <= 39 ? 1 : 2,
  };
  const score = Object.values(parts).reduce((a, b) => a + b, 0), single3 = Object.values(parts).some((p) => p === 3);
  const level = score >= 7 ? 'high' : score >= 5 || single3 ? 'medium' : score >= 1 ? 'low' : 'none';
  return { score, level, parts, response: level === 'high' ? 'Emergency assessment by critical-care competent team' : level === 'medium' ? 'Urgent review by clinician with critical-care competencies' : level === 'low' ? 'Ward-based response; increase monitoring' : 'Routine monitoring' };
}

export const ageFrom = (dob: string) => Math.floor((Date.now() - new Date(dob).getTime()) / 31_557_600_000);
export function mrnFor(n: number) {
  const body = String(100000 + n); let sum = 0; for (const ch of body) sum = (sum * 10 + Number(ch)) % 97;
  return `AU-${new Date().getFullYear()}-${body}${String.fromCharCode(65 + (sum % 26))}`;
}
