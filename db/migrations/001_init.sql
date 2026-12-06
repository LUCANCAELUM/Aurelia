-- AURELIA by Abuya — schema v1 (SQLite dialect, portable ANSI-style SQL).
-- All data in this schema is SYNTHETIC when seeded by the bundled seed script.

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  mfa_secret_enc TEXT,
  mfa_enabled INTEGER NOT NULL DEFAULT 0,
  patient_id INTEGER,
  department TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  last_login TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,               -- sha256(token); the raw token is never stored
  user_id INTEGER NOT NULL REFERENCES users(id),
  csrf TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT, ua TEXT,
  revoked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE audit_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  user_id INTEGER, username TEXT, role TEXT,
  action TEXT NOT NULL,
  entity TEXT, entity_id TEXT,
  outcome TEXT NOT NULL,
  ip TEXT,
  detail TEXT,                       -- identifiers/codes only, never clinical content
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

CREATE TABLE patients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mrn TEXT NOT NULL UNIQUE,
  national_id_enc TEXT,              -- AES-256-GCM field encryption
  first_name TEXT NOT NULL, last_name TEXT NOT NULL,
  dob TEXT NOT NULL, sex TEXT NOT NULL,
  phone TEXT, email TEXT, address TEXT,
  blood_group TEXT, language TEXT DEFAULT 'English',
  status TEXT NOT NULL DEFAULT 'outpatient',  -- outpatient|ed|admitted|discharged
  created_at TEXT NOT NULL
);
CREATE INDEX idx_patients_name ON patients(last_name, first_name);

CREATE TABLE allergies (id INTEGER PRIMARY KEY AUTOINCREMENT, patient_id INTEGER NOT NULL REFERENCES patients(id), substance TEXT NOT NULL, reaction TEXT, severity TEXT NOT NULL DEFAULT 'moderate');
CREATE TABLE conditions (id INTEGER PRIMARY KEY AUTOINCREMENT, patient_id INTEGER NOT NULL REFERENCES patients(id), name TEXT NOT NULL, icd10 TEXT, status TEXT NOT NULL DEFAULT 'active', onset TEXT);
CREATE TABLE emergency_contacts (id INTEGER PRIMARY KEY AUTOINCREMENT, patient_id INTEGER NOT NULL REFERENCES patients(id), name TEXT NOT NULL, relation TEXT, phone TEXT);
CREATE TABLE insurance (id INTEGER PRIMARY KEY AUTOINCREMENT, patient_id INTEGER NOT NULL REFERENCES patients(id), provider TEXT NOT NULL, policy_no_enc TEXT, plan TEXT, coverage_pct INTEGER DEFAULT 80, status TEXT DEFAULT 'unverified', verified_at TEXT);
CREATE TABLE consents (id INTEGER PRIMARY KEY AUTOINCREMENT, patient_id INTEGER NOT NULL REFERENCES patients(id), type TEXT NOT NULL, granted INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, updated_by TEXT, UNIQUE(patient_id, type));
CREATE TABLE documents (id INTEGER PRIMARY KEY AUTOINCREMENT, patient_id INTEGER NOT NULL REFERENCES patients(id), name TEXT NOT NULL, kind TEXT, size_kb INTEGER, sha256 TEXT, uploaded_by TEXT, created_at TEXT NOT NULL);

CREATE TABLE wards (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, floor INTEGER NOT NULL, type TEXT NOT NULL, department TEXT);
CREATE TABLE beds (id INTEGER PRIMARY KEY AUTOINCREMENT, ward_id INTEGER NOT NULL REFERENCES wards(id), label TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'available', isolation INTEGER NOT NULL DEFAULT 0, patient_id INTEGER REFERENCES patients(id), status_since TEXT);
CREATE TABLE admissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  ward_id INTEGER REFERENCES wards(id), bed_id INTEGER REFERENCES beds(id),
  admitted_at TEXT NOT NULL, discharged_at TEXT,
  reason TEXT, source TEXT DEFAULT 'direct',
  attending TEXT, department TEXT,
  status TEXT NOT NULL DEFAULT 'active',      -- active|pending_discharge|discharged
  expected_discharge TEXT
);
CREATE TABLE transfers (id INTEGER PRIMARY KEY AUTOINCREMENT, patient_id INTEGER NOT NULL, from_bed INTEGER, to_bed INTEGER, at TEXT NOT NULL, by_user TEXT, reason TEXT);
CREATE TABLE discharge_plans (
  admission_id INTEGER PRIMARY KEY REFERENCES admissions(id),
  clinical_clearance INTEGER NOT NULL DEFAULT 0,
  med_reconciliation INTEGER NOT NULL DEFAULT 0,
  billing_clearance INTEGER NOT NULL DEFAULT 0,
  documentation INTEGER NOT NULL DEFAULT 0,
  follow_up INTEGER NOT NULL DEFAULT 0,
  follow_up_date TEXT, notes TEXT, updated_by TEXT, updated_at TEXT
);

CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, patient_id INTEGER NOT NULL REFERENCES patients(id), author TEXT NOT NULL, author_role TEXT, kind TEXT NOT NULL, body TEXT NOT NULL, ai_assisted INTEGER NOT NULL DEFAULT 0, signed INTEGER NOT NULL DEFAULT 0, signed_at TEXT, signature_hash TEXT, created_at TEXT NOT NULL);
CREATE TABLE vitals (id INTEGER PRIMARY KEY AUTOINCREMENT, patient_id INTEGER NOT NULL REFERENCES patients(id), recorded_at TEXT NOT NULL, hr INTEGER, sbp INTEGER, dbp INTEGER, rr INTEGER, temp REAL, spo2 INTEGER, recorded_by TEXT);
CREATE INDEX idx_vitals_patient ON vitals(patient_id, recorded_at);

CREATE TABLE drugs (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, generic TEXT NOT NULL, class TEXT, allergy_class TEXT, controlled INTEGER NOT NULL DEFAULT 0, stock INTEGER NOT NULL, reorder_level INTEGER NOT NULL, unit TEXT, batch TEXT, expiry_date TEXT, unit_price REAL, daily_use REAL);
CREATE TABLE prescriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  drug_id INTEGER NOT NULL REFERENCES drugs(id),
  dose TEXT NOT NULL, route TEXT, frequency TEXT, duration_days INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',     -- pending|verified|dispensed|cancelled
  prescriber TEXT, verified_by TEXT, dispensed_by TEXT,
  warnings TEXT, override_reason TEXT, reconciled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, dispensed_at TEXT
);
CREATE TABLE dispensing (id INTEGER PRIMARY KEY AUTOINCREMENT, prescription_id INTEGER NOT NULL, drug_id INTEGER NOT NULL, qty INTEGER NOT NULL, by_user TEXT NOT NULL, witness TEXT, at TEXT NOT NULL, controlled INTEGER NOT NULL DEFAULT 0);

CREATE TABLE lab_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  test_code TEXT NOT NULL, test_name TEXT NOT NULL, priority TEXT NOT NULL DEFAULT 'routine',
  status TEXT NOT NULL DEFAULT 'ordered',     -- ordered|collected|received|analysed|resulted|verified
  barcode TEXT NOT NULL UNIQUE,
  ordered_by TEXT, ordered_at TEXT NOT NULL, collected_at TEXT, received_at TEXT, resulted_at TEXT, verified_at TEXT, verified_by TEXT,
  value REAL, unit TEXT, ref_low REAL, ref_high REAL, flag TEXT, comment TEXT,
  critical_ack_by TEXT, critical_ack_at TEXT
);
CREATE INDEX idx_lab_patient ON lab_orders(patient_id);

CREATE TABLE imaging_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  modality TEXT NOT NULL, body_part TEXT NOT NULL, priority TEXT NOT NULL DEFAULT 'routine', indication TEXT,
  status TEXT NOT NULL DEFAULT 'requested',   -- requested|scheduled|in_progress|reported|verified
  accession TEXT NOT NULL UNIQUE, study_uid TEXT,
  scheduled_at TEXT, requested_by TEXT, requested_at TEXT NOT NULL,
  findings TEXT, impression TEXT, critical INTEGER NOT NULL DEFAULT 0, critical_ack_by TEXT, critical_ack_at TEXT,
  reported_by TEXT, reported_at TEXT
);

CREATE TABLE ambulances (id INTEGER PRIMARY KEY AUTOINCREMENT, callsign TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'en_route', eta_min INTEGER, summary TEXT, esi_est INTEGER, updated_at TEXT NOT NULL, visit_id INTEGER);
CREATE TABLE ed_rooms (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, type TEXT NOT NULL, visit_id INTEGER);
CREATE TABLE ed_visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  arrived_at TEXT NOT NULL, arrival_mode TEXT NOT NULL DEFAULT 'walk-in',
  complaint TEXT NOT NULL, esi INTEGER, status TEXT NOT NULL DEFAULT 'waiting',  -- waiting|triaged|in_treatment|awaiting_admission|admitted|discharged
  room_id INTEGER, doctor TEXT, triaged_at TEXT, seen_at TEXT, closed_at TEXT,
  escalated INTEGER NOT NULL DEFAULT 0, escalation_note TEXT
);
CREATE TABLE theatres (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'available', procedure_name TEXT, ends_at TEXT);

CREATE TABLE invoices (id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT NOT NULL UNIQUE, patient_id INTEGER NOT NULL REFERENCES patients(id), department TEXT, issued_at TEXT NOT NULL, due_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'issued', total REAL NOT NULL DEFAULT 0, paid REAL NOT NULL DEFAULT 0);
CREATE TABLE invoice_items (id INTEGER PRIMARY KEY AUTOINCREMENT, invoice_id INTEGER NOT NULL REFERENCES invoices(id), description TEXT NOT NULL, qty INTEGER NOT NULL, unit_price REAL NOT NULL);
CREATE TABLE payments (id INTEGER PRIMARY KEY AUTOINCREMENT, invoice_id INTEGER NOT NULL REFERENCES invoices(id), amount REAL NOT NULL, method TEXT NOT NULL, ref TEXT, at TEXT NOT NULL, cashier TEXT);
CREATE TABLE claims (id INTEGER PRIMARY KEY AUTOINCREMENT, invoice_id INTEGER NOT NULL REFERENCES invoices(id), patient_id INTEGER NOT NULL, insurer TEXT NOT NULL, amount REAL NOT NULL, status TEXT NOT NULL DEFAULT 'draft', submitted_at TEXT, reason TEXT);
CREATE TABLE expenses (id INTEGER PRIMARY KEY AUTOINCREMENT, category TEXT NOT NULL, department TEXT, amount REAL NOT NULL, date TEXT NOT NULL, description TEXT, recorded_by TEXT);

CREATE TABLE staff (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, name TEXT NOT NULL, role TEXT NOT NULL, department TEXT NOT NULL, email TEXT, phone TEXT, status TEXT NOT NULL DEFAULT 'active', hire_date TEXT, workload_pct INTEGER DEFAULT 60, rating REAL DEFAULT 4.0);
CREATE TABLE credentials (id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id INTEGER NOT NULL REFERENCES staff(id), kind TEXT NOT NULL, number TEXT, expires_on TEXT NOT NULL);
CREATE TABLE shifts (id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id INTEGER NOT NULL REFERENCES staff(id), date TEXT NOT NULL, type TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, department TEXT);
CREATE INDEX idx_shifts_date ON shifts(date);
CREATE TABLE attendance (id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id INTEGER NOT NULL REFERENCES staff(id), date TEXT NOT NULL, clock_in TEXT, clock_out TEXT, status TEXT NOT NULL DEFAULT 'present');
CREATE TABLE leave_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id INTEGER NOT NULL REFERENCES staff(id), type TEXT NOT NULL, from_date TEXT NOT NULL, to_date TEXT NOT NULL, reason TEXT, status TEXT NOT NULL DEFAULT 'pending', decided_by TEXT);

CREATE TABLE appointments (id INTEGER PRIMARY KEY AUTOINCREMENT, patient_id INTEGER NOT NULL REFERENCES patients(id), staff_id INTEGER NOT NULL REFERENCES staff(id), department TEXT NOT NULL, starts_at TEXT NOT NULL, duration_min INTEGER NOT NULL DEFAULT 20, status TEXT NOT NULL DEFAULT 'scheduled', reason TEXT, created_at TEXT NOT NULL);
CREATE INDEX idx_appt_start ON appointments(starts_at);
CREATE TABLE waiting_list (id INTEGER PRIMARY KEY AUTOINCREMENT, patient_id INTEGER NOT NULL REFERENCES patients(id), department TEXT NOT NULL, priority TEXT NOT NULL DEFAULT 'routine', note TEXT, added_at TEXT NOT NULL);
CREATE TABLE reminders (id INTEGER PRIMARY KEY AUTOINCREMENT, appointment_id INTEGER NOT NULL REFERENCES appointments(id), channel TEXT NOT NULL, scheduled_for TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued');

CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, patient_id INTEGER REFERENCES patients(id), ward_id INTEGER, text TEXT NOT NULL, due_at TEXT, done INTEGER NOT NULL DEFAULT 0, priority TEXT DEFAULT 'normal', created_by TEXT);
CREATE TABLE handovers (id INTEGER PRIMARY KEY AUTOINCREMENT, ward_id INTEGER NOT NULL REFERENCES wards(id), author TEXT NOT NULL, shift TEXT NOT NULL, created_at TEXT NOT NULL, summary TEXT, payload TEXT NOT NULL, acknowledged_by TEXT);

CREATE TABLE metrics_daily (date TEXT PRIMARY KEY, admissions INTEGER, discharges INTEGER, ed_visits INTEGER, occupancy REAL, revenue REAL, expenses REAL, lab_orders INTEGER, imaging_orders INTEGER, overtime_hours REAL);
CREATE TABLE pharmacy_usage (date TEXT NOT NULL, drug_class TEXT NOT NULL, units INTEGER NOT NULL, PRIMARY KEY (date, drug_class));
