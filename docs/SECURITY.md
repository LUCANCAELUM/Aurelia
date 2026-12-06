# Security notes

No system is "unhackable", and this one has had **no independent penetration test or security audit**. This document lists what is implemented, what is not, and what you must do before real use.

## Implemented controls
- **Authentication**: scrypt hashing (N=65536, r=8, p=2, parameters stored with each hash), generic login errors, dummy hash for unknown users, lockout after 5 failures (15 min), login rate limit (10/min/IP), global API limit (600/min).
- **MFA**: TOTP (RFC 6238) enrolment/verification; secrets stored AES-256-GCM encrypted. The posture panel flags privileged accounts without MFA.
- **Sessions**: random token, only its SHA-256 stored server-side; HttpOnly + SameSite=Strict cookie (`Secure` + HSTS when `COOKIE_SECURE=true`); 20 min idle / 8 h absolute expiry; revocable by admins; client also auto-logs out when idle.
- **CSRF**: per-session token header + Origin check on state-changing requests.
- **Authorization**: RBAC matrix (`server/src/rbac.ts`) enforced on every route server-side; the UI only hides what the server would refuse. Patients can only reach their own record. Dashboards null out finance data unless `fin:read`.
- **Input validation**: zod schemas on every body; parameterised SQL everywhere (no string-built queries from user data except whitelisted constants).
- **Encryption**: AES-256-GCM field-level encryption for national ID and insurance policy numbers. Key from `DATA_ENCRYPTION_KEY` (required when `NODE_ENV=production`); a local dev key file is used otherwise.
- **Audit**: append-only, hash-chained `audit_log` (SQLite triggers reject UPDATE/DELETE; `/api/security/audit/verify` recomputes the chain). Entries hold codes and IDs only — no PHI. Reads of patient/EMR data are audited; denials are audited.
- **Logging**: structured JSON with a field allow-list; error responses never echo request bodies.
- **Headers**: CSP, X-Content-Type-Options, frame-ancestors none, referrer policy, HSTS (when secure).
- **Clinical safety guards**: allergy/interaction/duplicate checks with audited overrides, controlled-drug witness, specimen barcode gating, critical-result acknowledgement, discharge dependency gate.
- **Consent / retention / backup**: per-patient consents (patient self-service in the portal), retention review report (no automatic deletion of clinical/financial records), online SQLite backup endpoint.

## Known limits (be honest with yourself)
- SQLite is a single-node database; no replication or high availability. Backups are local files — copy them off-host, encrypt them, and **test restores**. The encryption key must be backed up separately.
- Rate limiting is in-memory per process.
- Field encryption covers only the fields named above; the database file itself is not encrypted at rest (use disk/volume encryption).
- TLS is not terminated by the app; run behind a TLS-terminating reverse proxy and set `COOKIE_SECURE=true` (and `TRUST_PROXY=true` only behind a trusted proxy).
- The AI engine is a rule-based demo over a **small demonstration knowledge base** (drug interactions, lab ranges). It is not a clinical decision-support product. The `external` provider mode is an interface only.
- Insurance eligibility, reminder delivery and PACS/DICOM are **simulated/unconfigured**.
- Dependency audit: `npm run audit:deps` — run it in a networked environment; it was not run in the build sandbox.

## Production checklist
1. `SEED_DEMO=false`; remove demo accounts; create real accounts with MFA for every privileged user.
2. Set `DATA_ENCRYPTION_KEY` (32 random bytes, base64) from a secret manager; back it up separately.
3. HTTPS reverse proxy; `COOKIE_SECURE=true`; consider `TRUST_PROXY=true` only if applicable.
4. Encrypted volume; off-host encrypted backups; tested restore.
5. Independent penetration test, threat model review, clinical-safety review, and legal/regulatory assessment (HIPAA/GDPR/local law) before processing real patient data.
6. Replace the demo clinical knowledge base with a licensed, maintained drug/lab reference.
7. Plan a PostgreSQL (or other HA) migration if you need multi-node operation — not provided here.
