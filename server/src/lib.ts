import { HttpError, type Ctx } from './http.ts';
import { get, all } from './db.ts';
import { decrypt, mask } from './crypto.ts';
import { audit } from './audit.ts';
import { news2 } from './knowledge.ts';

export const int = (v: unknown, name = 'id'): number => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'bad_id', `Invalid ${name}`); return n; };
export const like = (q: string) => `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
export const fullName = (p: any) => `${p.first_name} ${p.last_name}`;
export function patientOr404(id: number) { const p = get('SELECT * FROM patients WHERE id=?', id); if (!p) throw new HttpError(404, 'patient_not_found'); return p; }
export const touch = (c: Ctx, id: number, action = 'patient.view') => audit(c.actor(), action, 'patient', id);
export const safePatient = (p: any) => { const { national_id_enc, ...rest } = p; return { ...rest, national_id_masked: mask(decrypt(national_id_enc)) }; };
export function latestVitals(pid: number) {
  const v = get('SELECT * FROM vitals WHERE patient_id=? ORDER BY recorded_at DESC LIMIT 1', pid);
  return v ? { ...v, news2: news2(v) } : null;
}
export const currentAdmission = (pid: number) => get('SELECT a.*, w.name ward, b.label bed FROM admissions a LEFT JOIN wards w ON w.id=a.ward_id LEFT JOIN beds b ON b.id=a.bed_id WHERE a.patient_id=? AND a.status<>? ORDER BY a.admitted_at DESC LIMIT 1', pid, 'discharged');
export const minutesSince = (iso?: string | null) => (iso ? Math.round((Date.now() - new Date(iso).getTime()) / 60000) : 0);
export const rows = all;
