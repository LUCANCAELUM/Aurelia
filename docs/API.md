# AURELIA API reference

Base path `/api`. JSON in/out. Auth is a server-side session cookie (`au_session`, HttpOnly, SameSite=Strict).
Every state-changing request (`POST/PUT/PATCH/DELETE`) must send the `x-csrf-token` header (returned by `/api/auth/login` and `/api/auth/me`) and a same-origin `Origin`.
Errors: `{ "error": "<code>", "message": "<safe text>" }` — never contains PHI. Validation failures are `422 validation_failed`.
Authorization is enforced server-side per route by permission (see `server/src/rbac.ts`, `ROLE_PERMS`); a route listing several permissions allows a user holding any of them. Denials are audited.

This table is generated from the route definitions in `server/src/modules/*.ts`.

| Method | Path | Permission(s) | Module |
|---|---|---|---|
| POST | `/api/auth/login` | public (rate-limited, lockout) | auth |
| GET | `/api/ping` | public | auth |
| GET | `/api/admin/roles` | security:view / users:admin | admin |
| GET | `/api/admin/users` | users:admin | admin |
| POST | `/api/admin/users` | users:admin | admin |
| PATCH | `/api/admin/users/:id` | users:admin | admin |
| GET | `/api/security/overview` | security:view | admin |
| GET | `/api/security/audit` | security:view | admin |
| GET | `/api/security/audit/verify` | security:view | admin |
| GET | `/api/security/sessions` | security:view | admin |
| POST | `/api/security/sessions/revoke` | security:admin | admin |
| GET | `/api/security/retention` | security:view | admin |
| POST | `/api/security/retention/purge-sessions` | security:admin | admin |
| POST | `/api/security/backup` | security:admin | admin |
| GET | `/api/security/consents` | security:view | admin |
| GET | `/api/ai/patient/:id` | ai:clinical | ai |
| POST | `/api/ai/patient/:id/draft` | ai:clinical | ai |
| POST | `/api/ai/chat` | assistant:use | ai |
| GET | `/api/auth/me` | any signed-in user | auth |
| POST | `/api/auth/logout` | any signed-in user | auth |
| POST | `/api/auth/password` | any signed-in user | auth |
| POST | `/api/auth/mfa/setup` | any signed-in user | auth |
| POST | `/api/auth/mfa/enable` | any signed-in user | auth |
| POST | `/api/auth/mfa/disable` | any signed-in user | auth |
| GET | `/api/health` | any signed-in user | auth |
| GET | `/api/finance/overview` | fin:read | biz |
| GET | `/api/finance/invoices` | fin:read | biz |
| GET | `/api/finance/invoices/:id` | fin:read | biz |
| POST | `/api/finance/invoices` | fin:bill | biz |
| POST | `/api/finance/invoices/:id/pay` | fin:pay | biz |
| POST | `/api/finance/invoices/:id/void` | fin:bill | biz |
| GET | `/api/finance/claims` | fin:read | biz |
| POST | `/api/finance/claims` | fin:claims | biz |
| POST | `/api/finance/claims/:id/submit` | fin:claims | biz |
| POST | `/api/finance/claims/:id/decision` | fin:claims | biz |
| POST | `/api/finance/insurance/:id/verify` | fin:claims / patients:write | biz |
| GET | `/api/finance/expenses` | fin:read | biz |
| POST | `/api/finance/expenses` | fin:expense | biz |
| GET | `/api/hr/staff` | hr:read | biz |
| POST | `/api/hr/staff` | hr:write | biz |
| PATCH | `/api/hr/staff/:id` | hr:write | biz |
| GET | `/api/hr/shifts` | hr:read | biz |
| POST | `/api/hr/shifts` | hr:write | biz |
| POST | `/api/hr/clock` | any signed-in user | biz |
| GET | `/api/hr/attendance` | hr:read | biz |
| GET | `/api/hr/leave` | hr:read | biz |
| POST | `/api/hr/leave` | hr:write | biz |
| POST | `/api/hr/leave/:id/decision` | hr:write | biz |
| GET | `/api/hr/credentials` | hr:read | biz |
| POST | `/api/hr/credentials` | hr:write | biz |
| GET | `/api/hr/workload` | hr:read | biz |
| GET | `/api/appointments/doctors` | appt:read / portal:self | biz |
| GET | `/api/appointments/availability` | appt:read / portal:self | biz |
| GET | `/api/appointments` | appt:read | biz |
| POST | `/api/appointments` | appt:write | biz |
| POST | `/api/portal/appointments` | portal:self | biz |
| POST | `/api/appointments/:id/reschedule` | appt:write | biz |
| POST | `/api/appointments/:id/cancel` | appt:write | biz |
| POST | `/api/appointments/:id/checkin` | appt:write | biz |
| POST | `/api/appointments/:id/complete` | appt:write | biz |
| POST | `/api/appointments/waiting` | appt:write | biz |
| POST | `/api/appointments/waiting/:id/promote` | appt:write | biz |
| POST | `/api/appointments/reminders/run` | appt:write | biz |
| GET | `/api/lab/catalog` | lab:read | clinical |
| GET | `/api/lab/orders` | lab:read | clinical |
| POST | `/api/lab/orders` | lab:order | clinical |
| POST | `/api/lab/orders/:id/advance` | lab:process | clinical |
| POST | `/api/lab/orders/:id/result` | lab:process | clinical |
| POST | `/api/lab/orders/:id/verify` | lab:verify | clinical |
| POST | `/api/lab/orders/:id/ack-critical` | lab:order / lab:verify | clinical |
| GET | `/api/lab/analytics` | lab:read | clinical |
| GET | `/api/radiology/worklist` | rad:read | clinical |
| POST | `/api/radiology/orders` | rad:order | clinical |
| POST | `/api/radiology/orders/:id/schedule` | rad:read / rad:order / rad:report | clinical |
| POST | `/api/radiology/orders/:id/start` | rad:report | clinical |
| POST | `/api/radiology/orders/:id/report` | rad:report | clinical |
| POST | `/api/radiology/orders/:id/verify` | rad:report | clinical |
| POST | `/api/radiology/orders/:id/ack-critical` | rad:read / rad:order / rad:report | clinical |
| GET | `/api/radiology/dicom` | rad:read | clinical |
| GET | `/api/pharmacy/inventory` | pharm:read | clinical |
| GET | `/api/pharmacy/prescriptions` | pharm:read | clinical |
| POST | `/api/pharmacy/check` | pharm:prescribe / pharm:verify / pharm:read | clinical |
| POST | `/api/pharmacy/prescriptions` | pharm:prescribe | clinical |
| POST | `/api/pharmacy/prescriptions/:id/verify` | pharm:verify | clinical |
| POST | `/api/pharmacy/prescriptions/:id/dispense` | pharm:dispense | clinical |
| POST | `/api/pharmacy/prescriptions/:id/cancel` | pharm:prescribe / pharm:verify | clinical |
| POST | `/api/pharmacy/inventory/:id/restock` | pharm:inventory | clinical |
| GET | `/api/pharmacy/controlled-audit` | pharm:read | clinical |
| GET | `/api/pharmacy/reconcile/:patientId` | pharm:read | clinical |
| POST | `/api/pharmacy/reconcile/:patientId` | pharm:verify / emr:sign | clinical |
| GET | `/api/radar` | radar:view | insights |
| POST | `/api/radar/apply` | radar:view | insights |
| GET | `/api/dashboard` | dashboard:view | insights |
| GET | `/api/twin` | twin:view | insights |
| GET | `/api/analytics` | analytics:view | insights |
| GET | `/api/ed/board` | ed:read | ops |
| POST | `/api/ed/visits` | ed:write | ops |
| POST | `/api/ed/visits/:id/triage` | ed:write | ops |
| PATCH | `/api/ed/visits/:id/assign` | ed:write | ops |
| POST | `/api/ed/visits/:id/disposition` | ed:write | ops |
| POST | `/api/ed/visits/:id/escalate` | ed:write | ops |
| POST | `/api/ed/ambulances` | ed:write | ops |
| PATCH | `/api/ed/ambulances/:id` | ed:write | ops |
| POST | `/api/ed/ambulances/:id/arrive` | ed:write | ops |
| GET | `/api/beds` | beds:read | ops |
| POST | `/api/beds/:id/assign` | beds:write | ops |
| POST | `/api/beds/:id/status` | beds:write | ops |
| POST | `/api/beds/:id/transfer` | beds:write | ops |
| GET | `/api/discharge` | discharge:rw / fin:pay | ops |
| POST | `/api/discharge/:id/start` | discharge:rw | ops |
| PATCH | `/api/discharge/:id/step` | discharge:rw / fin:pay | ops |
| POST | `/api/discharge/:id/complete` | discharge:rw | ops |
| GET | `/api/handover` | handover:rw | ops |
| POST | `/api/handover` | handover:rw | ops |
| POST | `/api/handover/:id/acknowledge` | handover:rw | ops |
| GET | `/api/tasks` | handover:rw | ops |
| POST | `/api/tasks` | handover:rw | ops |
| POST | `/api/tasks/:id/done` | handover:rw | ops |
| GET | `/api/patients` | patients:read | patients |
| POST | `/api/patients` | patients:write | patients |
| GET | `/api/patients/:id` | patients:read | patients |
| PATCH | `/api/patients/:id` | patients:write | patients |
| POST | `/api/patients/:id/allergies` | patients:write | patients |
| POST | `/api/patients/:id/conditions` | emr:write | patients |
| POST | `/api/patients/:id/contacts` | patients:write | patients |
| POST | `/api/patients/:id/insurance` | patients:write | patients |
| PUT | `/api/patients/:id/consents` | patients:write | patients |
| POST | `/api/patients/:id/documents` | patients:write | patients |
| GET | `/api/patients/:id/timeline` | patients:read | patients |
| GET | `/api/patients/:id/emr` | emr:read | patients |
| POST | `/api/patients/:id/notes` | emr:write | patients |
| PATCH | `/api/notes/:id` | emr:write | patients |
| POST | `/api/notes/:id/sign` | emr:sign | patients |
| POST | `/api/patients/:id/vitals` | emr:write | patients |
| GET | `/api/patients/:id/fhir` | emr:read | patients |
| GET | `/api/portal/me` | portal:self | patients |
| PUT | `/api/portal/consents` | portal:self | patients |
| GET | `/api/search` | search:use | patients |

Other auth endpoints (`/api/auth/logout`, `/api/auth/me`, `/api/auth/password`, `/api/auth/mfa/*`) live in `server/src/modules/auth.ts`.

## Notable behaviours
- `POST /api/pharmacy/prescriptions` returns `409 safety_override_required` (with the warnings) for allergy / major interaction conflicts unless `override_reason` (≥10 chars) is supplied; overrides are audited.
- `POST /api/pharmacy/prescriptions/:id/dispense` requires an independent witness for controlled drugs.
- `POST /api/lab/orders/:id/advance` requires the specimen barcode; mismatches are rejected and audited.
- `POST /api/discharge/:id/complete` returns `409 discharge_incomplete` until all five steps are done.
- `GET /api/patients/:id/fhir` returns a FHIR R4 `Bundle` (read-only export; this is not a FHIR server).
- `GET /api/security/audit/verify` recomputes the audit hash chain.
- AI endpoints (`/api/ai/*`) return `AI-GENERATED SUGGESTION`, `verified:false`; they never diagnose, prescribe or order.
