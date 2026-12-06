# Feature status (honest)

Legend: ✅ working and exercised · 🟡 working but simulated/limited · ⛔ not implemented

## Platform
| Area | Status | Notes |
|---|---|---|
| UI: dark/light glassmorphism, animated logo + boot, cinematic login, page transitions, charts | ✅ | Custom CSS/canvas; hand-made SVG charts. Smoke-tested in Chromium for all 13 roles. |
| 3D animated, morphing logo (reacts to navigation) | ✅ | Canvas lattice assembling into "A" → hex → helix |
| RBAC, sessions, CSRF, rate limit, lockout, scrypt, TOTP MFA | ✅ | 26 automated API tests |
| Immutable hash-chained audit + verify | ✅ | Tamper test included |
| Field-level encryption | ✅ | National ID, policy numbers |
| Docker | 🟡 | Files provided; **never built or run** by the author |
| PostgreSQL / Prisma | ⛔ | SQLite via `node:sqlite`; SQL is portable but untested elsewhere |
| Frontend type-checking | 🟡 | Bundles and runs; a full `tsc` pass of `web/` was not run offline (no `@types/react` in the sandbox). Run `npm run typecheck` after `npm install`. |
| Unit/E2E tests for the UI | ⛔ | Only a manual-style Playwright smoke run during development (not shipped) |

## Modules
| Module | Status | Notes |
|---|---|---|
| A Command center | ✅ | KPIs, alerts, forecast, funnel, department performance (finance hidden without permission) |
| B Patients / 360 | ✅ | Registration with duplicate warning, 360 ring, journey timeline, consents, documents (metadata + hash only; no file storage) |
| C AI clinical intelligence | 🟡 | Rule-based demo; labelled, unverified, never diagnoses/prescribes; draft notes require clinician review |
| D Emergency | ✅ | ESI, targets/breaches, rooms, ambulance pre-arrival |
| E Beds/wards | ✅ | Assign/transfer/status, isolation, cleaning |
| F EMR / FHIR | 🟡 | Notes (draft→sign), vitals+NEWS2, FHIR R4 **export** bundle; not a FHIR server |
| G Laboratory | ✅ | Barcode gating, flags, critical ack, TAT analytics |
| H Radiology | 🟡 | Worklist/reporting/critical flow ✅; DICOM/PACS **not connected** (readiness panel only) |
| I Pharmacy | ✅ | Safety checks, override audit, dispensing, controlled register, stock forecast |
| J Finance | 🟡 | Invoices, payments, claims, expenses ✅; insurer eligibility/claims are **simulated** |
| K Workforce | ✅ | Roster, clock, leave, credentials, workload (ratios are illustrative) |
| L Appointments | ✅ | Conflict-free booking, waiting list; reminder **delivery simulated** |
| M AI assistant | 🟡 | Intent-based, permission-gated per query, demo mode. `external` provider is an interface only |
| N Analytics | 🟡 | Real computation over **synthetic** history; statistical forecasts (weekday-seasonal + trend, 80% band) |

## Signature features
Digital Twin ✅ · Patient Journey ✅ · Predictive Radar ✅ (heuristic) · Zero-Fragmentation Workspace ✅ · Handover Intelligence ✅ · Resource Brain ✅ (suggestions with an explicit Apply) · Smart Discharge ✅ · Universal Search ✅ (permission-aware)
