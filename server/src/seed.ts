// Synthetic demo data. EVERYTHING here is fabricated: names are random combinations, phone numbers use the
// reserved fictional 555-01xx range, e-mails use the reserved example.test domain. No real person is represented.
import { db, get, insert, run, tx, all } from './db.ts';
import { encrypt, hashPassword } from './crypto.ts';
import { LAB_CATALOG, flagFor, interactionsBetween, allergyConflicts, mrnFor } from './knowledge.ts';
import { audit } from './audit.ts';
import type { Role } from './rbac.ts';

export const DEMO_PASSWORD = 'Aurelia!Demo2026';
function mulberry(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const R = mulberry(20260101);
const rnd = (a: number, b: number) => a + Math.floor(R() * (b - a + 1));
const pick = <T,>(a: T[]): T => a[Math.floor(R() * a.length)];
const chance = (p: number) => R() < p;
const T0 = Date.now();
const ago = (min: number) => new Date(T0 - min * 60_000).toISOString();
const dayStr = (off: number) => new Date(T0 + off * 86_400_000).toISOString().slice(0, 10);
const money = (n: number) => Math.round(n * 100) / 100;

const FIRST = ['Ada', 'Bruno', 'Chloe', 'Dmitri', 'Elena', 'Farid', 'Grace', 'Hiro', 'Imani', 'Jonas', 'Kaya', 'Leo', 'Maya', 'Nico', 'Olga', 'Pablo', 'Quinn', 'Rosa', 'Sven', 'Tara', 'Umar', 'Vera', 'Wen', 'Ximena', 'Yusuf', 'Zara', 'Amir', 'Bianca', 'Cyrus', 'Dana', 'Emeka', 'Fiona', 'Gabriel', 'Hana', 'Ivan', 'Jada', 'Kofi', 'Luz', 'Mateo', 'Nadia'];
const LAST = ['Abara', 'Bergström', 'Castillo', 'Dlamini', 'Eriksen', 'Fontaine', 'Gupta', 'Hartmann', 'Ishikawa', 'Jovanović', 'Kowalski', 'Lindgren', 'Mbeki', 'Novak', 'Okonkwo', 'Petrova', 'Quispe', 'Rahimi', 'Silva', 'Tanaka', 'Underwood', 'Vasquez', 'Wanjiru', 'Xu', 'Yilmaz', 'Zielinski', 'Adeyemi', 'Brandt', 'Chowdhury', 'Dubois'];
const DEPTS = ['Emergency', 'Cardiology', 'Surgery', 'Internal Medicine', 'Paediatrics', 'Maternity', 'Intensive Care', 'Outpatient'];
const INSURERS = ['Aurora Mutual', 'Meridian Health Cover', 'Summit Assure', 'Harbor Life Insurance'];

const ACCOUNTS: { username: string; name: string; role: Role; dept: string; staffRole: string }[] = [
  { username: 'superadmin', name: 'Sam Root', role: 'super_admin', dept: 'Administration', staffRole: 'IT Security' },
  { username: 'hospadmin', name: 'Marcus Reid', role: 'hospital_admin', dept: 'Administration', staffRole: 'Hospital Administrator' },
  { username: 'director', name: 'Dr. Helena Voss', role: 'medical_director', dept: 'Internal Medicine', staffRole: 'Medical Director' },
  { username: 'doctor', name: 'Dr. Amara Okafor', role: 'doctor', dept: 'Cardiology', staffRole: 'Doctor' },
  { username: 'nurse', name: 'Tomas Kerrigan', role: 'nurse', dept: 'Internal Medicine', staffRole: 'Nurse' },
  { username: 'pharmacist', name: 'Ines Duarte', role: 'pharmacist', dept: 'Pharmacy', staffRole: 'Pharmacist' },
  { username: 'labsci', name: 'Kofi Mensah', role: 'lab_scientist', dept: 'Laboratory', staffRole: 'Laboratory Scientist' },
  { username: 'radiologist', name: 'Dr. Yuki Sato', role: 'radiologist', dept: 'Radiology', staffRole: 'Radiologist' },
  { username: 'reception', name: 'Lina Petrov', role: 'receptionist', dept: 'Outpatient', staffRole: 'Receptionist' },
  { username: 'cashier', name: 'Omar Farouk', role: 'cashier', dept: 'Finance', staffRole: 'Cashier' },
  { username: 'accountant', name: 'Grace Whitfield', role: 'accountant', dept: 'Finance', staffRole: 'Accountant' },
  { username: 'hr', name: 'Beatrice Mwangi', role: 'hr_officer', dept: 'Human Resources', staffRole: 'HR Officer' },
  { username: 'patient', name: 'Jordan Sample', role: 'patient', dept: '', staffRole: '' },
];
const DOCTORS: [string, string][] = [['Dr. Amara Okafor', 'Cardiology'], ['Dr. Lucas Brandt', 'Emergency'], ['Dr. Mei Tanaka', 'Internal Medicine'], ['Dr. Rafael Ortega', 'Surgery'], ['Dr. Priya Raman', 'Paediatrics'], ['Dr. Sofia Lindqvist', 'Maternity'], ['Dr. Idris Haddad', 'Intensive Care'], ['Dr. Naledi Dube', 'Outpatient']];

const DRUGS: [string, string, string, string | null, number, string, number, number][] = [
  // name, generic, class, allergy_class, controlled, unit, price, daily use
  ['Amoxicillin 500mg', 'amoxicillin', 'antibiotic', 'penicillin', 0, 'cap', 0.4, 90], ['Piperacillin-Tazobactam 4.5g', 'piperacillin-tazobactam', 'antibiotic', 'penicillin', 0, 'vial', 9, 25],
  ['Ceftriaxone 1g', 'ceftriaxone', 'antibiotic', 'cephalosporin', 0, 'vial', 3.5, 40], ['Azithromycin 250mg', 'azithromycin', 'antibiotic', 'macrolide', 0, 'tab', 1.2, 30],
  ['Clarithromycin 500mg', 'clarithromycin', 'antibiotic', 'macrolide', 0, 'tab', 1.5, 20], ['Ciprofloxacin 500mg', 'ciprofloxacin', 'antibiotic', 'quinolone', 0, 'tab', 0.8, 25],
  ['Co-trimoxazole 480mg', 'co-trimoxazole', 'antibiotic', 'sulfonamide', 0, 'tab', 0.3, 30], ['Metformin 500mg', 'metformin', 'antidiabetic', null, 0, 'tab', 0.1, 160],
  ['Insulin glargine 100u/mL', 'insulin glargine', 'antidiabetic', null, 0, 'pen', 24, 8], ['Lisinopril 10mg', 'lisinopril', 'ace inhibitor', null, 0, 'tab', 0.15, 120],
  ['Amlodipine 5mg', 'amlodipine', 'calcium channel blocker', null, 0, 'tab', 0.1, 110], ['Spironolactone 25mg', 'spironolactone', 'diuretic', null, 0, 'tab', 0.2, 50],
  ['Furosemide 40mg', 'furosemide', 'diuretic', null, 0, 'tab', 0.1, 90], ['Warfarin 5mg', 'warfarin', 'anticoagulant', null, 0, 'tab', 0.2, 60],
  ['Enoxaparin 40mg', 'enoxaparin', 'anticoagulant', null, 0, 'syringe', 6, 45], ['Aspirin 75mg', 'aspirin', 'antiplatelet', 'nsaid', 0, 'tab', 0.05, 140],
  ['Clopidogrel 75mg', 'clopidogrel', 'antiplatelet', null, 0, 'tab', 0.3, 60], ['Ibuprofen 400mg', 'ibuprofen', 'nsaid', 'nsaid', 0, 'tab', 0.1, 130],
  ['Diclofenac 50mg', 'diclofenac', 'nsaid', 'nsaid', 0, 'tab', 0.15, 60], ['Paracetamol 500mg', 'paracetamol', 'analgesic', null, 0, 'tab', 0.03, 400],
  ['Tramadol 50mg', 'tramadol', 'opioid', 'opioid', 1, 'cap', 0.4, 25], ['Morphine 10mg/mL', 'morphine', 'opioid', 'opioid', 1, 'amp', 2.2, 18],
  ['Codeine 30mg', 'codeine', 'opioid', 'opioid', 1, 'tab', 0.3, 15], ['Diazepam 5mg', 'diazepam', 'benzodiazepine', null, 1, 'tab', 0.2, 12],
  ['Simvastatin 20mg', 'simvastatin', 'statin', null, 0, 'tab', 0.1, 100], ['Atorvastatin 40mg', 'atorvastatin', 'statin', null, 0, 'tab', 0.15, 90],
  ['Omeprazole 20mg', 'omeprazole', 'ppi', null, 0, 'cap', 0.1, 140], ['Salbutamol inhaler 100mcg', 'salbutamol', 'bronchodilator', null, 0, 'inhaler', 3, 30],
  ['Prednisolone 5mg', 'prednisolone', 'steroid', null, 0, 'tab', 0.05, 70], ['Digoxin 125mcg', 'digoxin', 'cardiac glycoside', null, 0, 'tab', 0.2, 25],
  ['Amiodarone 200mg', 'amiodarone', 'antiarrhythmic', null, 0, 'tab', 0.6, 20], ['Sertraline 50mg', 'sertraline', 'ssri', null, 0, 'tab', 0.2, 45],
  ['Potassium chloride 600mg', 'potassium chloride', 'electrolyte', null, 0, 'tab', 0.2, 40], ['Nitroglycerin 400mcg', 'nitroglycerin', 'nitrate', null, 0, 'spray', 5, 10],
  ['Sildenafil 50mg', 'sildenafil', 'pde5 inhibitor', null, 0, 'tab', 0.8, 8], ['Methotrexate 2.5mg', 'methotrexate', 'antimetabolite', null, 0, 'tab', 0.5, 6],
  ['Ondansetron 4mg', 'ondansetron', 'antiemetic', null, 0, 'tab', 0.4, 50], ['Oxytocin 10IU', 'oxytocin', 'uterotonic', null, 0, 'amp', 1.8, 14],
];

const WARDS: [string, number, string, string, number, number][] = [ // name, floor, type, dept, beds, occupied
  ['Medical Ward A', 2, 'general', 'Internal Medicine', 16, 14], ['Surgical Ward B', 2, 'surgical', 'Surgery', 14, 11], ['Intensive Care Unit', 3, 'icu', 'Intensive Care', 10, 8],
  ['Cardiac Care Unit', 3, 'icu', 'Cardiology', 8, 6], ['Isolation Unit', 3, 'isolation', 'Internal Medicine', 6, 3], ['Maternity Ward', 4, 'maternity', 'Maternity', 12, 9], ['Paediatrics Ward', 4, 'paeds', 'Paediatrics', 10, 6],
];
const REASONS: Record<string, [string, string, string][]> = { // [reason, condition, icd10]
  general: [['Community-acquired pneumonia', 'Pneumonia', 'J18.9'], ['Decompensated heart failure', 'Heart failure', 'I50.9'], ['Urinary sepsis', 'Urinary tract infection', 'N39.0'], ['COPD exacerbation', 'COPD', 'J44.1'], ['Atrial fibrillation with rapid rate', 'Atrial fibrillation', 'I48.91'], ['Diabetic ketoacidosis', 'Type 2 diabetes mellitus', 'E11.10']],
  surgical: [['Acute appendicitis — post-op', 'Appendicitis', 'K35.80'], ['Laparoscopic cholecystectomy', 'Cholecystitis', 'K81.0'], ['Hip fracture — post-op', 'Femoral neck fracture', 'S72.00'], ['Small bowel obstruction', 'Bowel obstruction', 'K56.60']],
  icu: [['Septic shock', 'Sepsis', 'A41.9'], ['Acute respiratory failure', 'Respiratory failure', 'J96.00'], ['STEMI — post PCI', 'Myocardial infarction', 'I21.3'], ['Ischaemic stroke', 'Stroke', 'I63.9'], ['Cardiogenic shock', 'Heart failure', 'I50.9']],
  isolation: [['Influenza A with pneumonia', 'Influenza', 'J10.0'], ['Suspected tuberculosis', 'Tuberculosis', 'A15.0'], ['Norovirus gastroenteritis', 'Gastroenteritis', 'A08.1']],
  maternity: [['Post-partum monitoring', 'Postpartum care', 'Z39.2'], ['Pre-eclampsia monitoring', 'Pre-eclampsia', 'O14.9'], ['Labour — induction', 'Labour', 'O80']],
  paeds: [['Bronchiolitis', 'Bronchiolitis', 'J21.9'], ['Gastroenteritis with dehydration', 'Gastroenteritis', 'A09'], ['Asthma exacerbation', 'Asthma', 'J45.9']],
};
const CHRONIC: [string, string][] = [['Hypertension', 'I10'], ['Type 2 diabetes mellitus', 'E11.9'], ['Asthma', 'J45.9'], ['Chronic kidney disease stage 3', 'N18.3'], ['Hypothyroidism', 'E03.9'], ['Hyperlipidaemia', 'E78.5'], ['Osteoarthritis', 'M19.90'], ['Depression', 'F32.9']];
const ALLERGENS: [string, string, string][] = [['Penicillin', 'Rash', 'moderate'], ['Penicillin', 'Anaphylaxis', 'severe'], ['Sulfonamide', 'Rash', 'mild'], ['NSAIDs', 'Bronchospasm', 'moderate'], ['Codeine', 'Nausea/vomiting', 'mild'], ['Latex', 'Contact dermatitis', 'mild'], ['Peanuts', 'Anaphylaxis', 'severe'], ['Shellfish', 'Hives', 'moderate']];
const ED_COMPLAINTS: [string, number][] = [['Chest pain radiating to left arm', 2], ['Shortness of breath', 2], ['Fall with head injury', 2], ['Road traffic collision', 2], ['Allergic reaction with facial swelling', 2], ['Abdominal pain — right iliac fossa', 3], ['Fever and lethargy (child)', 3], ['Persistent vomiting', 3], ['Laceration to forearm', 4], ['Headache', 4], ['Back pain', 4], ['Ankle sprain', 5], ['Minor burn', 5]];

export async function seedDemo() {
  if (get('SELECT 1 FROM users LIMIT 1')) return;
  const hashes: string[] = [];
  for (let i = 0; i < ACCOUNTS.length; i++) hashes.push(await hashPassword(DEMO_PASSWORD));
  tx(() => {
    let pn = 0;
    // ---------- staff & users ----------
    const staffIds: Record<string, number> = {}, docStaff: { id: number; name: string; dept: string }[] = [];
    ACCOUNTS.forEach((a, i) => {
      const uid = insert('users', { username: a.username, email: `${a.username}@aurelia-demo.example.test`, name: a.name, role: a.role, password_hash: hashes[i], department: a.dept || null, created_at: ago(60 * 24 * 200) });
      if (a.role !== 'patient') staffIds[a.username] = insert('staff', { user_id: uid, name: a.name, role: a.staffRole, department: a.dept, email: `${a.username}@aurelia-demo.example.test`, phone: `+00 555 01${rnd(10, 99)} ${rnd(1000, 9999)}`, hire_date: dayStr(-rnd(300, 3000)), workload_pct: rnd(45, 85), rating: 4 + R() });
    });
    for (const [name, dept] of DOCTORS) {
      let id = (get('SELECT id FROM staff WHERE name=?', name) as any)?.id;
      if (!id) id = insert('staff', { name, role: 'Doctor', department: dept, email: `${name.split(' ').pop()!.toLowerCase()}@aurelia-demo.example.test`, phone: `+00 555 01${rnd(10, 99)} ${rnd(1000, 9999)}`, hire_date: dayStr(-rnd(300, 3000)), workload_pct: rnd(50, 95), rating: 4 + R() });
      docStaff.push({ id, name, dept });
    }
    const wardNurseDepts = ['Internal Medicine', 'Surgery', 'Intensive Care', 'Cardiology', 'Emergency', 'Maternity', 'Paediatrics'];
    for (let i = 0; i < 20; i++) insert('staff', { name: `Nurse ${pick(FIRST)} ${pick(LAST)}`, role: 'Nurse', department: wardNurseDepts[i % 7], email: `nurse${i}@aurelia-demo.example.test`, phone: `+00 555 01${rnd(10, 99)} ${rnd(1000, 9999)}`, hire_date: dayStr(-rnd(100, 2500)), workload_pct: rnd(40, 99), rating: 3.6 + R() * 1.3 });
    for (const [role, dept, n] of [['Laboratory Technician', 'Laboratory', 3], ['Radiographer', 'Radiology', 3], ['Pharmacy Technician', 'Pharmacy', 2], ['Porter', 'Facilities', 3]] as const)
      for (let i = 0; i < n; i++) insert('staff', { name: `${pick(FIRST)} ${pick(LAST)}`, role, department: dept, email: `${role.split(' ')[0].toLowerCase()}${i}@aurelia-demo.example.test`, hire_date: dayStr(-rnd(100, 2000)), workload_pct: rnd(40, 90), rating: 3.8 + R() });
    const doctorByDept = (d: string) => docStaff.find((x) => x.dept === d)?.name ?? 'Dr. Mei Tanaka';

    // ---------- wards & beds ----------
    const wardIds: number[] = [], bedsByWard: Record<number, number[]> = {};
    for (const [name, floor, type, dept, nBeds] of WARDS) {
      const wid = insert('wards', { name, floor, type, department: dept }); wardIds.push(wid); bedsByWard[wid] = [];
      for (let i = 1; i <= nBeds; i++) bedsByWard[wid].push(insert('beds', { ward_id: wid, label: `${name.split(' ').map((w) => w[0]).join('')}-${String(i).padStart(2, '0')}`, status: 'available', isolation: type === 'isolation' || (type === 'general' && i > nBeds - 2) ? 1 : 0, status_since: ago(rnd(30, 900)) }));
    }

    // ---------- drugs ----------
    const drugIds: number[] = [];
    DRUGS.forEach(([name, generic, cls, ac, ctrl, unit, price, use], i) => {
      const low = i % 9 === 3, expSoon = i % 7 === 2, expired = i === 5;
      drugIds.push(insert('drugs', { name, generic, class: cls, allergy_class: ac, controlled: ctrl, unit, unit_price: price, daily_use: use, stock: low ? Math.round(use * rnd(2, 4)) : Math.round(use * rnd(12, 40)), reorder_level: Math.round(use * 7), batch: `B${rnd(1000, 9999)}`, expiry_date: expired ? dayStr(-9) : expSoon ? dayStr(rnd(5, 55)) : dayStr(rnd(120, 700)) }));
    });
    const drugRow = (id: number) => get('SELECT * FROM drugs WHERE id=?', id)!;

    // ---------- patients ----------
    const labCounter = { n: 100200 };
    const makePatient = (o: { age: [number, number]; sex?: 'F' | 'M'; status: string; first?: string; last?: string }) => {
      const sex = o.sex ?? (chance(0.5) ? 'F' : 'M'), age = rnd(o.age[0], o.age[1]);
      const id = insert('patients', {
        mrn: mrnFor(++pn), national_id_enc: encrypt(`SYN-${rnd(100000, 999999)}`), first_name: o.first ?? pick(FIRST), last_name: o.last ?? pick(LAST),
        dob: dayStr(-(age * 365 + rnd(0, 364))), sex, phone: `+00 555 01${rnd(10, 99)} ${rnd(1000, 9999)}`, email: `patient${pn}@aurelia-demo.example.test`,
        address: `${rnd(1, 200)} Synthetic Street, Demo City`, blood_group: pick(['O+', 'O-', 'A+', 'A-', 'B+', 'AB+']), status: o.status, created_at: ago(60 * 24 * rnd(1, 700)),
      });
      for (let i = rnd(0, age > 40 ? 3 : 1); i > 0; i--) { const [n, c] = pick(CHRONIC); if (!get('SELECT 1 FROM conditions WHERE patient_id=? AND name=?', id, n)) insert('conditions', { patient_id: id, name: n, icd10: c, onset: dayStr(-rnd(200, 4000)) }); }
      if (chance(0.35)) { const [s, r, sev] = pick(ALLERGENS); insert('allergies', { patient_id: id, substance: s, reaction: r, severity: sev }); }
      for (let i = rnd(1, 2); i > 0; i--) insert('emergency_contacts', { patient_id: id, name: `${pick(FIRST)} ${pick(LAST)}`, relation: pick(['Spouse', 'Parent', 'Sibling', 'Child', 'Friend']), phone: `+00 555 01${rnd(10, 99)} ${rnd(1000, 9999)}` });
      if (chance(0.85)) insert('insurance', { patient_id: id, provider: pick(INSURERS), policy_no_enc: encrypt(`POL-${rnd(10000000, 99999999)}`), plan: pick(['Standard', 'Plus', 'Premier']), coverage_pct: pick([70, 80, 90, 100]), status: chance(0.7) ? 'verified' : 'unverified', verified_at: chance(0.7) ? ago(rnd(60, 6000)) : null });
      for (const t of ['treatment', 'data_sharing', 'research', 'telehealth', 'marketing']) insert('consents', { patient_id: id, type: t, granted: t === 'treatment' ? 1 : chance(0.55) ? 1 : 0, updated_at: ago(rnd(100, 90000)), updated_by: 'registration' });
      if (chance(0.6)) insert('documents', { patient_id: id, name: pick(['Referral letter.pdf', 'Previous discharge summary.pdf', 'ECG tracing.pdf', 'Consent form.pdf']), kind: 'pdf', size_kb: rnd(40, 900), sha256: Array.from({ length: 64 }, () => '0123456789abcdef'[rnd(0, 15)]).join(''), uploaded_by: 'Lina Petrov', created_at: ago(rnd(100, 50000)) });
      return id;
    };
    const vit = (sev: number) => sev === 0 ? { hr: rnd(60, 90), sbp: rnd(108, 140), dbp: rnd(65, 85), rr: rnd(12, 18), temp: 36.2 + R() * 1, spo2: rnd(95, 99) } : sev === 1 ? { hr: rnd(95, 112), sbp: rnd(98, 108), dbp: rnd(60, 72), rr: rnd(20, 23), temp: 37.8 + R() * 0.9, spo2: rnd(93, 95) } : { hr: rnd(118, 138), sbp: rnd(82, 96), dbp: rnd(45, 58), rr: rnd(25, 31), temp: 38.6 + R() * 0.8, spo2: rnd(86, 91) };
    const addVitals = (pid: number, n: number, lastSev: number, lastAgoMin: number) => {
      for (let i = 0; i < n; i++) { const last = i === n - 1, v = vit(last ? lastSev : i > n - 3 && lastSev > 0 ? 1 : 0); insert('vitals', { patient_id: pid, recorded_at: ago(last ? lastAgoMin : lastAgoMin + (n - 1 - i) * rnd(240, 420)), ...v, temp: Math.round(v.temp * 10) / 10, recorded_by: 'Nurse team' }); }
    };
    const addLab = (pid: number, code: string, status: string, orderedAgo: number, value?: number, priority = 'routine', by = 'Dr. Mei Tanaka') => {
      const t = LAB_CATALOG.find((x) => x.code === code)!;
      const o: any = { patient_id: pid, test_code: code, test_name: t.name, priority, status, barcode: `AUL${String(++labCounter.n).padStart(8, '0')}`, ordered_by: by, ordered_at: ago(orderedAgo), unit: t.unit, ref_low: t.low, ref_high: t.high };
      const step = (m: number) => ago(Math.max(1, orderedAgo - m));
      if (status !== 'ordered') o.collected_at = step(rnd(8, 20));
      if (!['ordered', 'collected'].includes(status)) o.received_at = step(rnd(20, 35));
      if (['resulted', 'verified'].includes(status)) {
        const v = value ?? (chance(0.8) ? t.low + (t.high - t.low) * (0.2 + R() * 0.6) : chance(0.5) ? t.high * (1.1 + R() * 0.3) : t.low * (0.7 + R() * 0.2));
        o.value = Math.round(v * 100) / 100; o.flag = flagFor(t, o.value); o.resulted_at = step(rnd(40, 90));
        if (status === 'verified') { o.verified_at = step(rnd(90, 120)); o.verified_by = 'Kofi Mensah'; }
        if (o.flag === 'LL' || o.flag === 'HH') { if (status === 'verified' && chance(0.7)) { o.critical_ack_by = by; o.critical_ack_at = o.verified_at; } }
      }
      return insert('lab_orders', o);
    };
    const labStatus = () => { const r = R(); return r < 0.5 ? 'verified' : r < 0.6 ? 'resulted' : r < 0.67 ? 'analysed' : r < 0.77 ? 'received' : r < 0.85 ? 'collected' : 'ordered'; };
    const addRx = (pid: number, drugId: number, status: string, prescriber: string, dose: string, agoMin = rnd(60, 3000)) => {
      const d: any = drugRow(drugId), allergies = all('SELECT * FROM allergies WHERE patient_id=?', pid);
      const active = all('SELECT d.* FROM prescriptions p JOIN drugs d ON d.id=p.drug_id WHERE p.patient_id=? AND p.status<>?', pid, 'cancelled');
      const warns = [...allergyConflicts(d, allergies).map((a: any) => ({ type: 'allergy', severity: 'severe', note: `Documented allergy: ${a.substance}` })), ...active.flatMap((x: any) => interactionsBetween(d, x).map((i) => ({ type: 'interaction', severity: i.severity, note: `${d.generic} + ${x.generic}: ${i.note}` })))];
      const rx = insert('prescriptions', { patient_id: pid, drug_id: drugId, dose, route: d.unit === 'vial' || d.unit === 'amp' || d.unit === 'syringe' ? 'IV/SC' : 'oral', frequency: pick(['once daily', 'twice daily', 'three times daily', 'as required']), duration_days: pick([3, 5, 7, 14, 30]), status, prescriber, warnings: JSON.stringify(warns), override_reason: warns.length ? 'Clinician override: benefit judged to outweigh risk; monitoring plan documented' : null, created_at: ago(agoMin), verified_by: status !== 'pending' ? 'Ines Duarte' : null, dispensed_by: status === 'dispensed' ? 'Ines Duarte' : null, dispensed_at: status === 'dispensed' ? ago(agoMin - 30) : null });
      if (status === 'dispensed') insert('dispensing', { prescription_id: rx, drug_id: drugId, qty: rnd(1, 20), by_user: 'Ines Duarte', witness: d.controlled ? 'Tomas Kerrigan' : null, at: ago(agoMin - 30), controlled: d.controlled });
      return rx;
    };
    const dIdx = (generic: string) => drugIds[DRUGS.findIndex((d) => d[1] === generic)];
    const noteBody = (kind: string, reason: string) => kind === 'nursing' ? 'Patient comfortable overnight. Observations stable and documented. Mobilised with assistance. Fluids encouraged. Call bell within reach.' : `Reviewed on ward round. Working diagnosis: ${reason}. Clinically ${pick(['improving', 'stable', 'requires close monitoring'])}. Plan: continue current treatment, review investigations, reassess in 24 hours.`;

    // ---------- admitted patients ----------
    const admitted: { pid: number; aid: number; wid: number; bed: number; reason: string; type: string }[] = [];
    WARDS.forEach(([wname, , type, dept, nBeds, occ], wi) => {
      const wid = wardIds[wi], beds = bedsByWard[wid];
      for (let i = 0; i < occ; i++) {
        const first = wi === 0 && i === 0;
        const reasonRow = first ? REASONS.general[4] : pick(REASONS[type]);
        const age: [number, number] = first ? [67, 67] : type === 'paeds' ? [1, 14] : type === 'maternity' ? [22, 40] : type === 'icu' ? [40, 85] : [25, 88];
        const pid = makePatient({ age, sex: type === 'maternity' ? 'F' : first ? 'M' : undefined, status: 'admitted', first: first ? 'Jordan' : undefined, last: first ? 'Sample' : undefined });
        if (!first) insert('conditions', { patient_id: pid, name: reasonRow[1], icd10: reasonRow[2], onset: dayStr(-rnd(1, 6)) });
        const pending = !first && chance(0.12) && type !== 'icu';
        const adm = insert('admissions', { patient_id: pid, ward_id: wid, bed_id: beds[i], admitted_at: ago(rnd(180, 60 * 24 * 6)), reason: reasonRow[0], source: chance(0.5) ? 'ed' : 'direct', attending: doctorByDept(dept), department: dept, status: pending ? 'pending_discharge' : 'active', expected_discharge: ago(-rnd(-300, 60 * 36)) });
        run('UPDATE beds SET status=?, patient_id=?, status_since=? WHERE id=?', 'occupied', pid, ago(rnd(180, 8000)), beds[i]);
        if (pending) { const steps = rnd(0, 3); insert('discharge_plans', { admission_id: adm, clinical_clearance: steps > 0 ? 1 : 0, med_reconciliation: steps > 1 ? 1 : 0, billing_clearance: steps > 2 ? 1 : 0, documentation: 0, follow_up: 0, updated_by: 'Tomas Kerrigan', updated_at: ago(rnd(20, 200)) }); }
        admitted.push({ pid, aid: adm, wid, bed: beds[i], reason: reasonRow[0], type });
      }
      // other beds: cleaning / maintenance / reserved
      const rest = beds.slice(occ);
      if (rest[0] && wi % 2 === 0) run('UPDATE beds SET status=?, status_since=? WHERE id=?', 'cleaning', ago(rnd(5, 40)), rest[0]);
      if (rest[1] && wi === 1) run('UPDATE beds SET status=?, status_since=? WHERE id=?', 'maintenance', ago(rnd(200, 900)), rest[1]);
      if (rest[2] && wi === 0) run('UPDATE beds SET status=?, status_since=? WHERE id=?', 'reserved', ago(30), rest[2]);
    });
    const demo = admitted[0]; // Jordan Sample — the demo patient (portal login `patient`)
    run('UPDATE users SET patient_id=? WHERE username=?', demo.pid, 'patient');
    insert('allergies', { patient_id: demo.pid, substance: 'Penicillin', reaction: 'Rash', severity: 'moderate' });
    insert('conditions', { patient_id: demo.pid, name: 'Hypertension', icd10: 'I10', onset: dayStr(-3000) });
    addRx(demo.pid, dIdx('warfarin'), 'dispensed', 'Dr. Amara Okafor', '5 mg'); addRx(demo.pid, dIdx('lisinopril'), 'dispensed', 'Dr. Amara Okafor', '10 mg');

    admitted.forEach((a, i) => {
      const sev = i === 3 || i === 17 || i === 40 ? 2 : i % 9 === 4 || i === 22 ? 1 : 0;
      addVitals(a.pid, rnd(5, 8), a.pid === demo.pid ? 0 : sev, rnd(20, 280));
      const labs = rnd(2, 5);
      for (let l = 0; l < labs; l++) addLab(a.pid, pick(LAB_CATALOG).code, labStatus(), rnd(30, 60 * 40), undefined, chance(0.15) ? 'stat' : 'routine');
      for (let m = rnd(1, 4); m > 0; m--) { const di = drugIds[rnd(0, DRUGS.length - 1)]; if (get('SELECT 1 FROM prescriptions WHERE patient_id=? AND drug_id=?', a.pid, di)) continue; addRx(a.pid, di, chance(0.7) ? 'dispensed' : chance(0.5) ? 'verified' : 'pending', doctorByDept('Internal Medicine'), pick(['5 mg', '10 mg', '500 mg', '1 g', '25 mg'])); }
      for (let n = rnd(1, 3); n > 0; n--) { const kind = n === 1 ? 'nursing' : 'progress', signed = kind === 'progress' ? chance(0.7) : chance(0.9); const at = ago(rnd(30, 3000)); insert('notes', { patient_id: a.pid, author: kind === 'nursing' ? 'Tomas Kerrigan' : 'Dr. Mei Tanaka', author_role: kind === 'nursing' ? 'nurse' : 'doctor', kind, body: noteBody(kind, a.reason), signed: signed ? 1 : 0, signed_at: signed ? at : null, signature_hash: signed ? Array.from({ length: 64 }, () => '0123456789abcdef'[rnd(0, 15)]).join('') : null, created_at: at }); }
      if (i % 4 === 0) insert('tasks', { patient_id: a.pid, ward_id: a.wid, text: pick(['Repeat potassium and creatinine this evening', 'Review chest X-ray result with team', 'Physiotherapy mobility assessment', 'Check INR before next warfarin dose', 'Social-work review for discharge support', 'Reassess pain score and analgesia']), due_at: ago(rnd(-240, 120)), priority: pick(['normal', 'high']), created_by: 'Dr. Mei Tanaka' });
    });
    // deterministic demo scenarios
    addLab(demo.pid, 'K', 'resulted', 150, 5.7, 'routine', 'Dr. Amara Okafor'); addLab(demo.pid, 'INR', 'verified', 400, 2.6, 'routine', 'Dr. Amara Okafor');
    addLab(admitted[5].pid, 'K', 'resulted', 90, 6.9, 'stat'); addLab(admitted[12].pid, 'LAC', 'resulted', 70, 5.1, 'stat'); // critical, un-acknowledged

    // ---------- imaging ----------
    const MODS: [string, string][] = [['XR', 'Chest'], ['XR', 'Left wrist'], ['CT', 'Head'], ['CT', 'Abdomen/pelvis'], ['US', 'Abdomen'], ['MRI', 'Knee'], ['CT', 'Chest (PE protocol)'], ['US', 'Obstetric'], ['XR', 'Pelvis']];
    for (let i = 0; i < 26; i++) {
      const a = pick(admitted), [m, bp] = MODS[i % MODS.length], status = pick(['requested', 'scheduled', 'scheduled', 'in_progress', 'reported', 'reported', 'verified', 'verified']);
      const crit = i === 4 || i === 11, rep = ['reported', 'verified'].includes(status) || crit;
      insert('imaging_orders', { patient_id: a.pid, modality: m, body_part: bp, priority: chance(0.2) ? 'urgent' : 'routine', indication: pick(['Query pneumonia', 'Trauma', 'Abdominal pain', 'Post-operative review', 'Persistent headache', 'Follow-up']), status: crit ? 'reported' : status, accession: `ACC${String(2026000 + i + 1)}`, study_uid: `2.25.${rnd(10 ** 14, 10 ** 15)}${rnd(10 ** 10, 10 ** 11)}`, scheduled_at: status === 'requested' ? null : ago(-rnd(-600, 2000)), requested_by: 'Dr. Mei Tanaka', requested_at: ago(rnd(60, 3000)), findings: rep ? (crit ? 'Large right-sided pneumothorax with mediastinal shift.' : 'No acute abnormality identified. Correlate clinically.') : null, impression: rep ? (crit ? 'CRITICAL: tension-type pneumothorax — immediate clinical review advised.' : 'No acute findings.') : null, critical: crit ? 1 : 0, reported_by: rep ? 'Dr. Yuki Sato' : null, reported_at: rep ? ago(rnd(20, 500)) : null });
    }

    // ---------- emergency department ----------
    const rooms: number[] = [];
    for (const [t, n] of [['resus', 2], ['acute', 6], ['minor', 4], ['obs', 2]] as const) for (let i = 1; i <= n; i++) rooms.push(insert('ed_rooms', { name: `${t[0].toUpperCase() + t.slice(1)} ${i}`, type: t }));
    const edPlan: [string, string, number][] = [['waiting', 'walk-in', 5], ['waiting', 'walk-in', 4], ['waiting', 'walk-in', 3], ['triaged', 'walk-in', 3], ['triaged', 'ambulance', 2], ['in_treatment', 'ambulance', 2], ['in_treatment', 'ambulance', 2], ['in_treatment', 'walk-in', 3], ['in_treatment', 'walk-in', 4], ['awaiting_admission', 'walk-in', 3], ['awaiting_admission', 'ambulance', 2]];
    let ri = 0; const edVisits: number[] = [];
    edPlan.forEach(([st, mode, esi], i) => {
      const [complaint, esiDef] = ED_COMPLAINTS.filter((c) => c[1] === esi)[0] ? pick(ED_COMPLAINTS.filter((c) => c[1] === esi)) : pick(ED_COMPLAINTS);
      const pid = makePatient({ age: complaint.includes('child') ? [2, 10] : [18, 85], status: 'ed' }), arrived = rnd(8, 300);
      const roomId = st === 'in_treatment' ? rooms[esi === 2 ? ri++ % 2 : 2 + (ri++ % 6)] : null;
      const vid = insert('ed_visits', { patient_id: pid, arrived_at: ago(arrived), arrival_mode: mode, complaint, esi: st === 'waiting' ? (i === 0 ? null : esi) : esi, status: st === 'waiting' && i === 0 ? 'waiting' : st, room_id: roomId, doctor: st === 'in_treatment' || st === 'awaiting_admission' ? doctorByDept('Emergency') : null, triaged_at: st !== 'waiting' || i > 0 ? ago(Math.max(1, arrived - 6)) : null, seen_at: ['in_treatment', 'awaiting_admission'].includes(st) ? ago(Math.max(1, arrived - 25)) : null, escalated: i === 6 ? 1 : 0, escalation_note: i === 6 ? 'Escalated to consultant: deteriorating observations' : null });
      if (roomId) run('UPDATE ed_rooms SET visit_id=? WHERE id=?', vid, roomId);
      addVitals(pid, rnd(1, 3), esi <= 2 ? 1 : 0, rnd(5, 60)); edVisits.push(vid);
      if (esi <= 3) addLab(pid, pick(['TROP', 'HGB', 'CRP', 'GLU']), pick(['collected', 'received', 'resulted']), arrived - 8, undefined, 'stat', doctorByDept('Emergency'));
    });
    for (let i = 0; i < 7; i++) { const pid = makePatient({ age: [4, 80], status: 'discharged' }), [cp, esi] = pick(ED_COMPLAINTS.filter((c) => c[1] >= 4)); const a = rnd(300, 900); insert('ed_visits', { patient_id: pid, arrived_at: ago(a), arrival_mode: 'walk-in', complaint: cp, esi, status: 'discharged', doctor: 'Dr. Lucas Brandt', triaged_at: ago(a - 10), seen_at: ago(a - rnd(30, 90)), closed_at: ago(a - rnd(100, 200)) }); }
    insert('ambulances', { callsign: 'AMB-12', status: 'en_route', eta_min: 6, summary: 'RTC, two casualties, GCS 13, suspected chest injury', esi_est: 2, updated_at: ago(2) });
    insert('ambulances', { callsign: 'AMB-07', status: 'en_route', eta_min: 14, summary: 'Chest pain, 58M, ECG changes, aspirin given', esi_est: 2, updated_at: ago(4) });
    insert('ambulances', { callsign: 'AMB-03', status: 'en_route', eta_min: 22, summary: 'Fall at home, 81F, query hip fracture', esi_est: 3, updated_at: ago(1) });
    for (const [n, s, p, e] of [['Theatre 1', 'in_use', 'Laparoscopic cholecystectomy', 55], ['Theatre 2', 'in_use', 'Total hip replacement', 130], ['Theatre 3', 'cleaning', null, 15], ['Theatre 4', 'available', null, null], ['Theatre 5', 'available', null, null]] as const)
      insert('theatres', { name: n, status: s, procedure_name: p, ends_at: e ? ago(-e) : null });

    // ---------- outpatients, appointments, waiting list ----------
    const outpatients: number[] = [demo.pid]; for (let i = 0; i < 38; i++) outpatients.push(makePatient({ age: [1, 90], status: 'outpatient' }));
    const slots = ['09:00', '09:20', '09:40', '10:00', '10:20', '10:40', '11:00', '11:20', '13:00', '13:20', '13:40', '14:00', '14:20', '14:40', '15:00', '15:20'];
    const apptIds: number[] = [];
    for (let off = -4; off <= 10; off++) for (const d of docStaff) {
      for (const s of [...slots].sort(() => R() - 0.5).slice(0, rnd(3, 6))) {
        const starts = `${dayStr(off)}T${s}:00.000Z`, past = new Date(starts).getTime() < T0;
        const id = insert('appointments', { patient_id: pick(outpatients.slice(1)), staff_id: d.id, department: d.dept, starts_at: starts, duration_min: 20, status: past ? pick(['completed', 'completed', 'completed', 'no_show', 'cancelled']) : off === 0 && chance(0.4) ? 'checked_in' : 'scheduled', reason: pick(['Follow-up', 'New consultation', 'Medication review', 'Results discussion', 'Pre-operative assessment']), created_at: ago(60 * 24 * rnd(2, 20)) });
        apptIds.push(id);
      }
    }
    for (const [off, s, st] of [[-8, '09:00', 'completed'], [3, '10:00', 'scheduled'], [9, '14:20', 'scheduled']] as const) { const d = docStaff[0]; if (!get('SELECT 1 FROM appointments WHERE staff_id=? AND starts_at=?', d.id, `${dayStr(off)}T${s}:00.000Z`)) insert('appointments', { patient_id: demo.pid, staff_id: d.id, department: d.dept, starts_at: `${dayStr(off)}T${s}:00.000Z`, status: st, reason: 'Cardiology follow-up', created_at: ago(60 * 24 * 12) }); }
    for (const a of all('SELECT id, starts_at FROM appointments WHERE status=? AND starts_at BETWEEN ? AND ?', 'scheduled', new Date(T0).toISOString(), new Date(T0 + 3 * 86400000).toISOString())) insert('reminders', { appointment_id: a.id, channel: pick(['sms', 'email']), scheduled_for: new Date(new Date(a.starts_at).getTime() - 86400000).toISOString(), status: new Date(a.starts_at).getTime() - 86400000 < T0 ? 'sent' : 'queued' });
    for (const d of ['Cardiology', 'Surgery', 'Outpatient', 'Internal Medicine', 'Paediatrics']) insert('waiting_list', { patient_id: pick(outpatients.slice(1)), department: d, priority: pick(['routine', 'urgent', 'routine']), note: 'Awaiting earlier slot', added_at: ago(60 * 24 * rnd(1, 20)) });

    // ---------- finance ----------
    const PRICE: Record<string, [string, number][]> = { default: [['Consultation', 80], ['Laboratory panel', 45], ['Medication', 60]], 'Intensive Care': [['ICU bed day', 1800], ['Ventilation support', 900], ['Laboratory panel', 45]], Surgery: [['Theatre session', 2500], ['Surgical ward bed day', 420], ['Anaesthesia', 600]], Emergency: [['ED assessment', 220], ['Imaging — XR', 120], ['Laboratory panel', 45]], Maternity: [['Maternity bed day', 380], ['Delivery suite', 1500]] };
    const everyone = all('SELECT id FROM patients').map((p: any) => p.id);
    for (let i = 0; i < 95; i++) {
      const pid = i === 0 ? demo.pid : pick(everyone), dept = pick(['Emergency', 'Surgery', 'Internal Medicine', 'Maternity', 'Intensive Care', 'Outpatient', 'Cardiology']);
      const items = (PRICE[dept] ?? PRICE.default).map(([d, p]) => [d, rnd(1, 3), p] as const), total = money(items.reduce((s, [, q, p]) => s + q * p, 0));
      const issuedAgo = rnd(1, 60), issued = new Date(T0 - issuedAgo * 86400000), due = new Date(issued.getTime() + 30 * 86400000);
      const r = R(), paidFrac = r < 0.5 ? 1 : r < 0.65 ? 0.4 : 0, status = paidFrac === 1 ? 'paid' : paidFrac > 0 ? 'partial' : due.getTime() < T0 ? 'overdue' : 'issued';
      const inv = insert('invoices', { number: `INV-${new Date(T0).getFullYear()}-${String(i + 1).padStart(6, '0')}`, patient_id: pid, department: dept, issued_at: issued.toISOString(), due_at: due.toISOString(), status, total, paid: money(total * paidFrac) });
      for (const [d, q, p] of items) insert('invoice_items', { invoice_id: inv, description: d, qty: q, unit_price: p });
      if (paidFrac > 0) insert('payments', { invoice_id: inv, amount: money(total * paidFrac), method: pick(['card', 'cash', 'bank transfer', 'insurance']), ref: `PAY${rnd(100000, 999999)}`, at: new Date(issued.getTime() + rnd(1, 20) * 86400000).toISOString(), cashier: 'Omar Farouk' });
      const ins: any = get('SELECT * FROM insurance WHERE patient_id=?', pid);
      if (ins && chance(0.75)) insert('claims', { invoice_id: inv, patient_id: pid, insurer: ins.provider, amount: money(total * ins.coverage_pct / 100), status: pick(['draft', 'submitted', 'submitted', 'approved', 'paid', 'rejected']), submitted_at: issued.toISOString(), reason: null });
    }
    run("UPDATE claims SET reason='Missing pre-authorisation reference' WHERE status='rejected'");
    for (let i = 0; i < 45; i++) insert('expenses', { category: pick(['Payroll', 'Medical supplies', 'Pharmaceuticals', 'Utilities', 'Equipment', 'Maintenance']), department: pick(DEPTS), amount: money(rnd(800, 42000)), date: dayStr(-rnd(0, 80)), description: 'Synthetic expense entry', recorded_by: 'Grace Whitfield' });

    // ---------- workforce ----------
    const staff = all('SELECT * FROM staff');
    for (const s of staff) {
      if (['Doctor', 'Nurse', 'Pharmacist', 'Radiologist', 'Medical Director', 'Laboratory Scientist'].includes(s.role)) insert('credentials', { staff_id: s.id, kind: s.role.includes('Nurse') ? 'Nursing licence' : 'Professional licence', number: `SYN-LIC-${rnd(10000, 99999)}`, expires_on: dayStr(s.id % 11 === 0 ? -12 : s.id % 7 === 0 ? rnd(5, 45) : rnd(120, 900)) });
      if (s.role === 'Doctor' || s.role === 'Nurse') insert('credentials', { staff_id: s.id, kind: 'BLS certification', number: `SYN-BLS-${rnd(1000, 9999)}`, expires_on: dayStr(s.id % 5 === 0 ? rnd(2, 40) : rnd(100, 500)) });
      for (let off = -6; off <= 10; off++) {
        if ((s.id + off) % 7 === 0 || (s.id * 3 + off) % 7 === 0) continue;
        const type = ['Day', 'Day', 'Evening', 'Night'][(s.id + off + 8) % 4], [st, en] = type === 'Day' ? ['07:00', '15:00'] : type === 'Evening' ? ['15:00', '23:00'] : ['23:00', '07:00'];
        insert('shifts', { staff_id: s.id, date: dayStr(off), type, start: st, end: en, department: s.department });
        if (off <= 0) insert('attendance', { staff_id: s.id, date: dayStr(off), clock_in: off === 0 && type !== 'Day' ? null : `${st}`, clock_out: off < 0 ? `${en}` : null, status: chance(0.06) ? 'late' : 'present' });
      }
    }
    for (const [sid, t, f, to, st] of [[staffIds.nurse, 'annual', 5, 12, 'pending'], [docStaff[2].id, 'conference', 8, 10, 'pending'], [staff[20].id, 'sick', -1, 1, 'approved'], [staff[25].id, 'annual', 2, 9, 'approved'], [docStaff[4].id, 'annual', 14, 20, 'pending']] as const)
      insert('leave_requests', { staff_id: sid, type: t, from_date: dayStr(f), to_date: dayStr(to), reason: 'Synthetic request', status: st });

    // ---------- handover, history metrics ----------
    for (const wid of wardIds) {
      const items = admitted.filter((a) => a.wid === wid).slice(0, 6).map((a) => ({ patient_id: a.pid, status: pick(['stable', 'stable', 'watch', 'unwell']), concern: pick(['None', 'Pain control', 'Falls risk', 'Awaiting scan result', 'Potassium recheck']), tasks: pick(['Repeat obs 4-hourly', 'Review bloods', 'None outstanding']) }));
      insert('handovers', { ward_id: wid, author: 'Tomas Kerrigan', shift: 'Night → Day', created_at: ago(rnd(240, 600)), summary: 'Synthetic handover entry', payload: JSON.stringify(items) });
    }
    const classes = [...new Set(DRUGS.map((d) => d[2]))];
    for (let d = 90; d >= 0; d--) {
      const date = dayStr(-d), dow = new Date(date).getUTCDay(), wk = dow === 0 || dow === 6 ? 0.8 : 1.05, trend = 1 + (90 - d) / 900, noise = () => 0.9 + R() * 0.2;
      const adm = Math.round(22 * wk * trend * noise()), eds = Math.round(78 * wk * noise() * (dow === 1 ? 1.25 : 1));
      insert('metrics_daily', { date, admissions: adm, discharges: Math.round(adm * (0.92 + R() * 0.12)), ed_visits: eds, occupancy: Math.min(97, Math.round((68 + (90 - d) / 8 + (R() - 0.5) * 8) * 10) / 10), revenue: Math.round(168000 * wk * trend * noise()), expenses: Math.round(131000 * noise()), lab_orders: Math.round(410 * wk * noise()), imaging_orders: Math.round(96 * wk * noise()), overtime_hours: Math.round(60 * (1 + (90 - d) / 300) * noise()) });
      for (const c of classes) insert('pharmacy_usage', { date, drug_class: c, units: Math.round((DRUGS.filter((x) => x[2] === c).reduce((s, x) => s + x[7], 0)) * wk * noise()) });
    }
    audit({ username: 'system', role: 'system' }, 'system.seed', 'database', null, 'ok', 'synthetic demo data loaded');
  });
}
