export type Role = 'super_admin' | 'hospital_admin' | 'medical_director' | 'doctor' | 'nurse' | 'pharmacist' | 'lab_scientist' | 'radiologist' | 'receptionist' | 'cashier' | 'accountant' | 'hr_officer' | 'patient';

export const ROLE_LABELS: Record<Role, string> = {
  super_admin: 'Super Administrator', hospital_admin: 'Hospital Administrator', medical_director: 'Medical Director', doctor: 'Doctor', nurse: 'Nurse',
  pharmacist: 'Pharmacist', lab_scientist: 'Laboratory Scientist', radiologist: 'Radiologist', receptionist: 'Receptionist', cashier: 'Cashier',
  accountant: 'Accountant', hr_officer: 'Human Resources Officer', patient: 'Patient',
};

// Fine-grained permissions. The server enforces these on every route; the UI only mirrors them for navigation.
const ALL = [
  'dashboard:view', 'radar:view', 'twin:view', 'twin:admin', 'analytics:view', 'search:use', 'assistant:use',
  'patients:read', 'patients:write', 'emr:read', 'emr:write', 'emr:sign', 'ai:clinical',
  'ed:read', 'ed:write', 'beds:read', 'beds:write', 'discharge:rw', 'handover:rw',
  'lab:read', 'lab:order', 'lab:process', 'lab:verify', 'rad:read', 'rad:order', 'rad:report',
  'pharm:read', 'pharm:prescribe', 'pharm:verify', 'pharm:dispense', 'pharm:inventory',
  'fin:read', 'fin:bill', 'fin:pay', 'fin:claims', 'fin:expense',
  'hr:read', 'hr:write', 'appt:read', 'appt:write', 'security:view', 'security:admin', 'users:admin', 'portal:self',
] as const;
export type Perm = (typeof ALL)[number];

const clinicalRead: Perm[] = ['patients:read', 'emr:read', 'ed:read', 'beds:read', 'lab:read', 'rad:read', 'pharm:read', 'appt:read'];
export const ROLE_PERMS: Record<Role, readonly Perm[]> = {
  super_admin: ALL,
  hospital_admin: ['dashboard:view', 'radar:view', 'twin:view', 'twin:admin', 'analytics:view', 'search:use', 'assistant:use', 'patients:read', 'ed:read', 'beds:read', 'beds:write', 'discharge:rw', 'handover:rw', 'lab:read', 'rad:read', 'pharm:read', 'fin:read', 'hr:read', 'hr:write', 'appt:read', 'appt:write', 'security:view'],
  medical_director: ['dashboard:view', 'radar:view', 'twin:view', 'analytics:view', 'search:use', 'assistant:use', ...clinicalRead, 'ai:clinical', 'discharge:rw', 'handover:rw', 'hr:read', 'security:view', 'fin:read'],
  doctor: ['dashboard:view', 'twin:view', 'search:use', 'assistant:use', ...clinicalRead, 'patients:write', 'emr:write', 'emr:sign', 'ai:clinical', 'ed:write', 'beds:write', 'discharge:rw', 'handover:rw', 'lab:order', 'rad:order', 'pharm:prescribe', 'appt:write', 'radar:view'],
  nurse: ['dashboard:view', 'twin:view', 'search:use', 'assistant:use', ...clinicalRead, 'patients:write', 'emr:write', 'ai:clinical', 'ed:write', 'beds:write', 'discharge:rw', 'handover:rw', 'lab:process', 'appt:write'],
  pharmacist: ['search:use', 'assistant:use', 'patients:read', 'emr:read', 'beds:read', 'pharm:read', 'pharm:verify', 'pharm:dispense', 'pharm:inventory', 'lab:read', 'ai:clinical', 'analytics:view'],
  lab_scientist: ['search:use', 'assistant:use', 'patients:read', 'lab:read', 'lab:process', 'lab:verify', 'analytics:view'],
  radiologist: ['search:use', 'assistant:use', 'patients:read', 'emr:read', 'rad:read', 'rad:report', 'lab:read', 'analytics:view'],
  receptionist: ['search:use', 'assistant:use', 'patients:read', 'patients:write', 'appt:read', 'appt:write', 'ed:read', 'beds:read', 'fin:read'],
  cashier: ['search:use', 'assistant:use', 'patients:read', 'fin:read', 'fin:pay'],
  accountant: ['dashboard:view', 'search:use', 'assistant:use', 'analytics:view', 'fin:read', 'fin:bill', 'fin:pay', 'fin:claims', 'fin:expense'],
  hr_officer: ['search:use', 'assistant:use', 'hr:read', 'hr:write', 'analytics:view'],
  patient: ['portal:self'],
};

export const can = (role: Role, perm: Perm) => (ROLE_PERMS[role] as readonly string[])?.includes(perm) ?? false;
