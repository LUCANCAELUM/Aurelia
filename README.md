# AURELIA by Abuya

**AURELIA** is a security-first Hospital Operating System (HOS) prototype designed to bring clinical workflows, hospital operations, administration, analytics and patient engagement into one permission-aware workspace.

> **Project status:** Demonstration / prototype software. The supplied project uses synthetic demo data. It is **not certified medical-device software**, is not a substitute for professional clinical judgement, and must not be used to make autonomous diagnosis or treatment decisions. Do not deploy it with real patient information until the production, security, clinical-safety and regulatory requirements in this document and `docs/SECURITY.md` have been addressed.

**Tagline:** *One intelligence. One hospital. Infinite possibilities.*

---

## Contents

- [Overview](#overview)
- [Core capabilities](#core-capabilities)
- [Application modules](#application-modules)
- [Architecture](#architecture)
- [Technology stack](#technology-stack)
- [User roles and access](#user-roles-and-access)
- [Security model](#security-model)
- [AI and clinical decision support](#ai-and-clinical-decision-support)
- [Data and integrations](#data-and-integrations)
- [Requirements](#requirements)
- [Installation and local development](#installation-and-local-development)
- [Configuration](#configuration)
- [Demo access](#demo-access)
- [Tests and maintenance](#tests-and-maintenance)
- [Deployment notes](#deployment-notes)
- [Known limitations and implementation status](#known-limitations-and-implementation-status)
- [Project structure](#project-structure)
- [Documentation](#documentation)

## Overview

AURELIA is intended to provide a unified operational environment for hospitals and healthcare facilities. Instead of treating patient records, emergency care, wards, diagnostics, pharmacy, finance and staffing as isolated applications, AURELIA brings these workflows together behind a shared interface and a server-enforced role-based access-control model.

The interface includes a command centre, clinical workspace, patient journey views, operational boards, analytics, a digital-twin-style visualisation and an AI assistant panel. The backend exposes a JSON API and stores application data in SQLite.

The current repository is an inspectable prototype. Some workflows are implemented and exercised by automated API tests; other capabilities are deliberately simulated, heuristic, limited or represented only as integration-readiness interfaces. See `docs/STATUS.md` and [Known limitations](#known-limitations-and-implementation-status).

## Core capabilities

- **Unified hospital workspace:** a single application shell with role-filtered navigation.
- **Patient 360:** patient registration, longitudinal timeline, allergies, conditions, contacts, insurance metadata, consents, notes, vitals and record views.
- **Clinical operations:** emergency triage, bed and ward management, handover, laboratory, radiology workflow, pharmacy and discharge.
- **Business operations:** invoices, payments, claims, expenses, appointments and workforce administration.
- **Operational intelligence:** command-centre KPIs, analytics, predictive radar and resource recommendations.
- **Digital Twin visualisation:** a visual representation of selected hospital operational information.
- **AURELIA Intelligence:** a permission-gated assistant and clinical-context drafting features. Outputs are explicitly marked as unverified AI-generated suggestions.
- **Security and accountability:** server-side permissions, session controls, MFA support, encryption for selected fields and a tamper-evident audit log.
- **Patient self-service:** a patient portal for the patient's own information and supported self-service workflows.

## Application modules

| Area | What it provides | Current implementation notes |
|---|---|---|
| Command Centre | Hospital KPIs, alerts, operational summaries, forecasts and department performance | Implemented; finance information is permission-filtered |
| Digital Twin | Visual operational overview | Implemented as a custom canvas projection, not a Three.js scene |
| Predictive Radar | Heuristic alerts and operational recommendations | Implemented; recommendations are not autonomous decisions |
| Analytics | Operational and historical charts and indicators | Computed from synthetic demonstration history |
| Patients / Patient 360 | Registration, patient details, timeline, allergies, consents, documents metadata and related records | Implemented; uploaded document binaries are not stored by the document metadata workflow |
| Clinical Workspace / EMR | Clinical notes, vitals, patient context and record workflows | Notes support draft-to-sign workflow; FHIR output is export-only |
| Emergency | Emergency board, triage, targets, room assignment and ambulance pre-arrival workflow | Implemented |
| Beds & Wards | Bed status, assignment, transfer, isolation and cleaning states | Implemented |
| Discharge | Coordinated discharge checklist and completion gate | Implemented; completion is blocked until required steps are complete |
| Handover | Clinical handover records, acknowledgements and tasks | Implemented |
| Laboratory | Test orders, specimen workflow, barcode checks, results, verification and critical-result acknowledgement | Implemented |
| Radiology | Imaging worklist, scheduling, reporting and critical-result workflow | Workflows implemented; PACS/DICOM connection is not implemented |
| Pharmacy | Prescription workflow, interaction/allergy checks, dispensing, stock and controlled-drug audit | Implemented with demonstration clinical rules and data |
| Appointments | Clinician availability, booking, waiting list, check-in and appointment workflow | Booking workflow implemented; reminder delivery is simulated |
| Finance | Invoices, payments, claims and expenses | Workflows implemented; insurer eligibility and claims processing are simulated |
| Workforce | Staff, shifts, attendance, leave, credentials and workload | Implemented; workload ratios are illustrative |
| Security | Users, roles, sessions, audit records, consent and retention views | Implemented subject to the limitations in `docs/SECURITY.md` |
| Patient Portal | Patient-facing access to the patient's own portal information and supported actions | Implemented with patient-scoped permissions |
| Universal Search | Permission-aware search across supported records | Implemented |
| AURELIA Intelligence | Assistant chat and patient-context draft suggestions | Rule-based demo engine; not a validated clinical AI system |

## Architecture

AURELIA uses a compact TypeScript architecture:

1. **Frontend:** React application with a custom CSS design system and page-level modules.
2. **HTTP/API layer:** Node.js HTTP server and a custom route-registration layer.
3. **Domain modules:** backend modules register authentication, patient, operational, clinical, business, insight, AI and administrative routes.
4. **Persistence:** SQLite through Node's built-in `node:sqlite` interface, with SQL migrations under `db/migrations/`.
5. **Validation and access control:** Zod request validation and server-side role/permission checks.
6. **Audit and cryptography:** dedicated audit, cryptography and logging utilities.

The browser interface is not the security boundary. The server validates permissions for protected operations and applies session and CSRF checks to state-changing requests.

### Request flow

```text
User's browser
     |
     v
React application
     |
     v
Same-origin JSON API (/api)
     |
     +--> Authentication and session validation
     |
     +--> CSRF / Origin checks for state changes
     |
     +--> Route permission checks (RBAC)
     |
     +--> Input validation (Zod)
     |
     +--> Domain module
     |
     +--> SQLite database
     |
     +--> Append-only audit trail for audited actions
```

## Technology stack

| Layer | Technology in this repository |
|---|---|
| Frontend | React 19, TypeScript |
| UI and visualisation | Custom CSS, canvas-based visual effects, hand-written SVG charts and React Icons |
| Frontend bundling | esbuild |
| Backend | Node.js HTTP server, TypeScript |
| Validation | Zod |
| Database | SQLite using `node:sqlite` |
| Authentication | scrypt password hashing, server-side sessions, TOTP MFA |
| Encryption | AES-256-GCM for selected sensitive fields |
| Testing | Node.js built-in test runner (`node:test`) and `tsx` |
| Container files | Dockerfile and Docker Compose configuration (provided but not verified) |

The repository does **not** currently use Express, Prisma, PostgreSQL, Tailwind, Framer Motion or Three.js. The interface and visual effects are implemented using the technologies listed above. A PostgreSQL/high-availability deployment is not included.

## User roles and access

The demo seed defines the following example roles. Actual access is determined by the permission matrix in `server/src/rbac.ts`, not merely by the visibility of a frontend menu item.

| Demo username | Role | Typical access area |
|---|---|---|
| `superadmin` | Super administrator | Platform administration and security |
| `hospadmin` | Hospital administrator | Hospital operations and administration |
| `director` | Medical director | Clinical oversight and analytics |
| `doctor` | Doctor | Patient records, clinical workspace and supported orders |
| `nurse` | Nurse | Ward workflows, handover and vitals |
| `pharmacist` | Pharmacist | Prescription verification, dispensing and pharmacy inventory |
| `labsci` | Laboratory scientist | Laboratory worklist and result processing |
| `radiologist` | Radiologist | Radiology worklist and reporting |
| `reception` | Receptionist | Patient registration and appointments |
| `cashier` | Cashier | Billing and payment workflows |
| `accountant` | Accountant | Finance and claims workflows |
| `hr` | HR officer | Workforce administration |
| `patient` | Patient | Own patient portal only |

Permissions are enforced on the server for each protected route. Patient portal access is scoped to the authenticated patient's own record. See `server/src/rbac.ts` and `docs/API.md`.

## Security model

Security controls implemented in the prototype include:

- Password hashing using Node's scrypt implementation.
- Generic login failure messages, login rate limiting and temporary lockout after repeated failed attempts.
- Server-side sessions with random tokens; only token hashes are stored server-side.
- HttpOnly, SameSite=Strict session cookies, with Secure-cookie and HSTS behaviour configurable for HTTPS deployments.
- TOTP-based multi-factor authentication, with MFA secrets encrypted at rest.
- Session idle and absolute-expiry limits, plus administrative session revocation.
- CSRF token and same-origin checks for state-changing API requests.
- Server-side role-based access control.
- Zod validation for request bodies and parameterised SQL queries.
- AES-256-GCM field-level encryption for selected national-ID and insurance-policy fields.
- Append-only, hash-chained audit records and an audit-chain verification endpoint.
- Structured logging with an allow-list and safe error responses.
- Clinical workflow guardrails, including audited safety overrides, controlled-drug witness requirements, specimen barcode checks and critical-result acknowledgement.

**Important:** These controls do not establish that the system is secure for production. The project has not had an independent penetration test or security audit. The SQLite database file is not encrypted as a whole, rate limits are process-local, and the application expects to run behind a properly configured TLS-terminating reverse proxy for production use. Review `docs/SECURITY.md` before deployment.

## AI and clinical decision support

The current AI provider is a built-in, rule-based demonstration engine operating over a small demonstration knowledge base. The project includes assistant interactions and patient-context draft suggestions.

AI outputs are labelled **AI-GENERATED · UNVERIFIED** and are returned with `verified: false`. They are suggestions only: they must not be treated as diagnoses, prescriptions, orders or independent clinical decisions. Draft clinical content requires review by an authorised clinician.

The `external` AI provider setting is an adapter interface; configuring the setting alone does not provide a production AI integration. Any external provider must be assessed for privacy, security, data-processing terms, clinical suitability and applicable law. Do not send identifiable patient information to an external AI service without an approved legal and technical basis.

## Data and integrations

- The seeded records and demo users are synthetic demonstration data.
- SQLite is the configured database. The application is designed as a single-node prototype, not a replicated database cluster.
- The patient FHIR endpoint provides a read-only FHIR R4 Bundle export; AURELIA is not currently a FHIR server.
- PACS/DICOM connectivity is not implemented; the radiology interface includes readiness/workflow elements only.
- Insurance eligibility and claims processing are simulated.
- Appointment reminder delivery is simulated.
- Patient document handling currently records metadata and a hash; it is not a full document-storage service.
- No live hospital information system, laboratory analyser, pharmacy network, insurer, payment gateway or national health exchange is configured in this repository.

Integrations should be treated as future implementation work until they have been connected, tested and documented.

## Requirements

- Node.js **22.5 or later**.
- npm.
- A supported operating system for Node.js.
- Network access for installing npm dependencies.
- A 32-byte base64 encryption key for production mode.

Check versions:

```bash
node --version
npm --version
```

## Installation and local development

From the project root:

```bash
npm install
```

Build the frontend and server bundles:

```bash
npm run build
```

Start the built application:

```bash
npm start
```

Open:

```text
http://localhost:8080
```

On first start, demo mode seeds synthetic users and data when `SEED_DEMO` is enabled. The default configuration enables demo seeding outside production unless overridden.

### Development workflow

Run the API server in development mode:

```bash
npm run dev
```

For rebuild-on-change:

```bash
npm run build:watch
```

The package scripts are defined in `package.json`. The development server and build watcher are separate processes; follow the project's script setup when running both.

### Useful commands

```bash
npm run build       # Build frontend and server
npm start           # Start built application
npm run dev         # Run TypeScript server in development
npm test            # Run API/security tests
npm run typecheck   # Type-check server and frontend
npm run seed        # Seed synthetic demonstration data
npm run backup      # Create a database backup
npm run audit:deps  # Audit production dependencies (requires network)
```

To reset a local demo database, stop the application and remove the configured SQLite database file (by default `data/aurelia.db`), then restart with demo seeding enabled. Preserve backups first if the database contains anything you need.

## Configuration

Copy the example environment file:

```bash
cp .env.example .env
```

Set values appropriate to the environment:

| Variable | Purpose | Example / default |
|---|---|---|
| `NODE_ENV` | Runtime environment | `development` |
| `PORT` | HTTP listening port | `8080` |
| `DB_PATH` | SQLite database path | `data/aurelia.db` |
| `DATA_ENCRYPTION_KEY` | Base64-encoded 32-byte encryption key | Required in production |
| `SEED_DEMO` | Seed synthetic demo users/data | `true` in demo mode; set `false` for production |
| `SESSION_IDLE_MINUTES` | Session idle timeout | `20` |
| `SESSION_ABSOLUTE_HOURS` | Absolute session lifetime | `8` |
| `COOKIE_SECURE` | Secure cookie/HSTS setting for HTTPS | `false` locally; `true` behind HTTPS |
| `TRUST_PROXY` | Trust forwarded client IP information | `false`; enable only behind a trusted proxy |
| `SCRYPT_N` | scrypt work factor | `65536` |
| `AI_PROVIDER` | AI provider mode | `demo` |
| `AI_API_URL` | External AI adapter URL | Empty by default |
| `AI_API_KEY` | External AI adapter key | Empty by default |

Generate a production encryption key:

```bash
openssl rand -base64 32
```

Store it in a secret manager or protected environment configuration. Back it up separately from the database. Losing the key can make encrypted field values unrecoverable. Never commit `.env`, production secrets or encryption keys to source control.

## Demo access

In demo mode, the seeded demo accounts share this password:

```text
Aurelia!Demo2026
```

Use the usernames listed in [User roles and access](#user-roles-and-access). The login screen also displays demo account shortcuts while demo mode is active.

**Demo credentials are public to anyone with this repository.** They are for local demonstration only. Disable demo seeding (`SEED_DEMO=false`), remove or rotate demo accounts, and create individual accounts with strong passwords and MFA before any non-demo deployment. Never expose a demo-mode instance to the public internet.

A useful demonstration scenario is to sign in as `doctor`, open the synthetic patient **Jordan Sample**, and test a prescription that triggers an allergy or interaction warning. The system requires a documented override reason for supported safety conflicts and records the override in the audit trail. This is a demonstration of workflow logic, not validated clinical decision support.

## Tests and maintenance

Run the automated tests:

```bash
npm test
```

The repository's README describes 26 API/security tests. The test suite uses an in-memory database for its API tests. Run the type checker after installing dependencies:

```bash
npm run typecheck
```

The project status notes that a complete frontend TypeScript check was not completed in the original offline authoring environment. Run it in your own environment and address any reported issues.

Before a release:

1. Run the test suite and type checker.
2. Review dependency vulnerabilities with `npm run audit:deps`.
3. Verify backup and restore procedures.
4. Test role permissions using each role.
5. Review audit-chain verification and security events.
6. Test all configured integrations in a non-production environment.
7. Obtain independent security, clinical-safety and regulatory reviews.

## Deployment notes

The repository includes a `Dockerfile` and `docker-compose.yml`, but the original project status records that Docker build/run was **not tested**. Treat container deployment as unverified until you build and test it in your target environment.

For any production-like deployment:

- Set `SEED_DEMO=false`.
- Supply `DATA_ENCRYPTION_KEY` from a secret manager.
- Terminate TLS at a trusted reverse proxy and set `COOKIE_SECURE=true`.
- Set `TRUST_PROXY=true` only when the app is behind a trusted proxy that sanitises forwarded headers.
- Use encrypted storage volumes and encrypted off-host backups.
- Test database restore procedures and maintain a separate protected copy of the encryption key.
- Restrict network access and administrative accounts.
- Add monitoring, alerting, incident response and patch management.
- Complete independent penetration testing, clinical-safety assessment and legal/regulatory review.

SQLite is suitable for the current single-node demonstration architecture. A PostgreSQL migration, replication and high availability are not included and would require separate engineering and testing.

## Known limitations and implementation status

The following distinctions are important:

### Implemented and exercised

- Main application shell, navigation and visual interface.
- Server-enforced role/permission checks.
- Authentication, session handling, CSRF protection and MFA workflows.
- Audit logging and audit-chain verification.
- Patient, emergency, bed, handover, laboratory, pharmacy and workforce workflows.
- Core appointment, discharge and finance workflows.
- Selected field-level encryption.

### Implemented but simulated or limited

- AI assistant and clinical intelligence: rule-based demonstration only.
- Analytics: computed from synthetic history.
- Predictive radar and resource recommendations: heuristic suggestions.
- Digital Twin: custom canvas-based visualisation, not a live connected hospital simulation.
- EMR interoperability: FHIR R4 export only.
- Radiology: workflow interface without PACS/DICOM integration.
- Finance: insurer eligibility and claims functions are simulated.
- Appointments: reminder delivery is simulated.
- Workforce: workload ratios are illustrative.
- Document handling: metadata and hash only, not complete binary file storage.

### Not implemented or not verified

- PostgreSQL/Prisma deployment.
- Multi-node replication and high availability.
- Live PACS/DICOM integration.
- Live insurer, payment, laboratory analyser or hospital-system integrations.
- Production-grade external AI integration.
- Independent penetration test or security certification.
- Docker build/run verification.
- Full automated frontend end-to-end test suite.

See `docs/STATUS.md` for the feature-by-feature status and `docs/SECURITY.md` for the security limitations and production checklist.

## Project structure

```text
AURELIA_by_Abuya/
├── server/
│   ├── src/
│   │   ├── modules/          # API domain modules
│   │   ├── ai.ts             # AI service logic
│   │   ├── audit.ts          # Audit trail
│   │   ├── config.ts         # Environment configuration
│   │   ├── crypto.ts         # Cryptographic helpers
│   │   ├── db.ts             # SQLite access and migrations
│   │   ├── http.ts           # HTTP server/router
│   │   ├── rbac.ts           # Role and permission model
│   │   ├── seed.ts           # Synthetic demo data
│   │   └── index.ts          # Application entry point
│   └── tests/                # API/security tests
├── web/
│   └── src/
│       ├── pages/            # Feature pages and workflows
│       ├── lib/              # API client and hooks
│       ├── App.tsx           # Main application shell
│       ├── Logo.tsx          # Branding and animated logo
│       └── styles.css        # UI design system
├── db/
│   └── migrations/           # SQL schema migrations
├── docs/
│   ├── API.md                # API route and permission reference
│   ├── SECURITY.md           # Security controls and production checklist
│   └── STATUS.md             # Feature status and limitations
├── scripts/
│   └── build.mjs             # esbuild build script
├── data/                     # Local database directory
├── Dockerfile
├── docker-compose.yml
├── .env.example
└── package.json
```

## Documentation

- **`docs/API.md`** — API endpoints, permissions, request behaviour and notable workflow rules.
- **`docs/SECURITY.md`** — implemented security controls, known limitations and production checklist.
- **`docs/STATUS.md`** — feature-by-feature implementation status.
- **`.env.example`** — available runtime configuration variables.

## Project principles

AURELIA is organised around five principles:

1. **One connected operational picture:** reduce fragmentation between clinical and administrative workflows.
2. **Least-privilege access:** users should access only the functions and records required by their responsibilities.
3. **Traceable actions:** sensitive access and important workflow decisions should be auditable.
4. **Human accountability:** AI and operational recommendations support authorised people; they do not replace professional judgement.
5. **Honest implementation status:** distinguish working software from simulations, integration placeholders and future work.

---

**AURELIA by Abuya**  
*One intelligence. One hospital. Infinite possibilities.*
