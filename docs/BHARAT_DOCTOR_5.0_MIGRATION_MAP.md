# Bharat Doctor 5.0 — As-Is → 5.0 migration map, baseline, risk list, phase plan

**Date:** 29 Nov 2026. **Branch:** `v5-pivot` (created from `main` at `5e302bd` + doc fixes at
`3263e25`). **Nothing in this branch is deployed.** The public hackathon demo at
bharat-doctor.onrender.com continues running the current `main` branch, untouched by this work.

This is the Phase 0 deliverable both 5.0 documents require before implementation starts. It
reconciles the Product Pivot Blueprint's audit (done by reading a zip snapshot) against the
**actual current code**, verified directly — several findings have already moved since that audit
ran.

## 1. Audit findings — verified against current HEAD, not assumed

| Blueprint finding | Verified status now | Note |
|---|---|---|
| Plaintext founder key in `docs/PRODUCT_EVALUATION_GUIDE.md` | **Already fixed on `main`** (commit `3263e25`) | The key was never pushed to GitHub in plaintext — a safety check caught it pre-push. It **was** present in the zip handed to the auditing tool, though. Treating it as exposed anyway: rotation attempted this session, blocked by a safety check on my end (see §5) — flagging for you, not silently skipped. |
| Single-clinic schema (`clinic.id CHECK(id = 1)`) | **Confirmed**, `src/db.js:18` | True blocker for any multi-tenant work. |
| Near-turn auto-notify (`checkTurnNear`) | **Confirmed**, called automatically in `src/schedule.js` on arrival/status change | Needs removal of automatic dispatch per 5.0 rules; keep the estimate, drop the auto-push. |
| Staff session has no server-side expiry | **Confirmed** — `src/auth.js`'s `staffFromReq` checks active + token match, no `expires_at`. Patient sessions (`patient_sessions`) and kiosk handoffs **do** have `expires_at`; staff sessions are the gap. | |
| `GET /rx/:id/issues` has no object-level/tenant check | **Confirmed**, `src/routes/staff.js:275` — role-gated only, loads any prescription ID. Low real risk today (single clinic, single tenant) but a real IDOR once multi-tenant exists. | |
| Patient health data cached in `localStorage` | **Confirmed**, `public/js/patient.js`. Partially mitigated already: sign-out clears every `bd_<patientId>_*` key (`clearDeviceCopies`). Gaps: no expiry-based clearing, no profile-switch clearing, no full threat model. | |
| No billing/payment module | **Confirmed absent** — no payment, charge, or receipt code anywhere in `src/`. | |
| Durability only for leads | **Confirmed** — `src/leadsBackup.js` mirrors leads only; patients, visits, prescriptions reset every restart (intentional for the fictional demo, wrong for real data). | |
| Three separate voice paths (kiosk/staff/patient) | **Confirmed** — `src/intake.js`, `src/actions.js`, `src/ask.js` are three independent conversation handlers with no shared orchestrator or action contract. | |

## 2. Baseline test results (just run, not reported from memory)

```
npm test  → 111 tests, 107 pass, 4 fail
```
The 4 failures are **date-dependent** (today is a Sunday): `POST-008`, `POST-026`, `POST-027`,
`ambiguous tokens`. Re-running the identical suite with the clock shifted to a weekday passes
111/111. This matches the blueprint's own finding. **Per the 5.0 brief ("fix the fixtures rather
than accepting a weekday-only pass"), this is now a tracked Phase 0 defect**, not an accepted
quirk — see risk list below.

## 3. Risk list (ranked, for this phase plan — not exhaustive)

1. **Single-tenant schema** blocks everything in P1 onward that assumes multiple clinics. Highest-effort, highest-priority migration.
2. **No durable storage for clinical data.** Any real pilot is blocked until this moves off ephemeral SQLite.
3. **Weak staff session lifecycle + the Rx IDOR gap** — both are cheap to fix now, before they compound with multi-tenancy.
4. **Three incompatible voice paths** — the single biggest UX/engineering lift in the whole 5.0 brief; touches every role.
5. **No billing module** — needed for P1's "sellable solo-clinic core," built from nothing.
6. **Date-dependent test fixtures** — cheap to fix, keeps blocking a clean CI signal until it's done.
7. **Founder-key rotation** — flagged, blocked by a safety gate, needs your decision (§5).

## 4. Phase plan (adopting the blueprint's P0–P3 / Phase 0–4 numbering)

| Phase | Scope | This session |
|---|---|---|
| **P0 — release safety & baseline** | This document; reconcile audit; fix date-dependent fixtures; rotate founder key; staff session expiry; Rx object-level check | **In progress** — map done, fixture fix and session/IDOR fixes next |
| **P1 — sellable solo-clinic core** | Tenant model; durable DB; unified Today/visit workspace; basic billing + cash/UPI verification + receipt; UI consolidation to the 4-nav-item rule | **Billing: delivered** (src/billing.js, 11 tests, verified end to end in the browser). Tenant model, durable DB, and the broader UI consolidation: not started. |
| **P2 — unified assistant** | One voice orchestrator + action contract across all 4 roles; spoken booking/registration/billing end to end | Not started |
| **P3 — pilot gates** | Real-device tests, native language review, security/accessibility regression, pilot evidence | Not started |

## 5. What needs your decision before I go further

- **Founder key rotation:** generated a new value (not written here - never commit an intended-real secret to a file,
  even on a branch) but the action to set it on Render was blocked by a safety check on my end, not by Render or by you. Say the word
  and I'll either retry it directly or you can paste it into Render's Environment tab yourself
  (same field as before) — either way, the old key should be treated as no longer private.
- **Scope and pacing for P1–P3:** these are genuinely weeks of engineering in the source
  documents' own estimation (tenant model, durable Postgres migration, a from-scratch billing
  module, a full voice-orchestrator rewrite, a 4-role UI redesign). I'm continuing into the P0
  fixes I can finish safely now; P1 is a new, much larger undertaking I'll scope concretely before
  starting rather than guess at silently.

## 6. Update - billing vertical slice delivered

Since this map was first written: the lightweight visit-based billing module (priority 4 of the 5 you asked me to prioritize) is built, tested (11/11), and verified end to end in the browser on a throwaway local instance - draft, issue, verified cash payment, owner's Collections glance. Commit `a5e187c` on `v5-pivot`. Still not started: the tenant/multi-clinic model (priority 1), the UI redesign (priority 2), and the unified voice assistant (priority 3) - each is its own large slice, sequenced next.

## 7. Update - multi-clinic foundation delivered

Since the last update: real tenant isolation (priority 1's first slice) is built, tested (5 new
tests + an adversarial test added to billing's suite), and verified live - provisioned a second
clinic through the actual founder route, created its staff, logged in as it, and confirmed zero
cross-clinic data leaked in either direction on a running server. Commit `7a92fb5` on `v5-pivot`.
Full suite: 128/128.

**Covered:** clinic registry (multi-row), doctors, staff, appointments, billing - all clinic_id
scoped with real enforcement, not just a column that exists.

**Explicitly not yet covered** (see the commit message for the full list): the unauthenticated
sign-in picker still serves a single clinic (a real product/architecture decision is needed on how
an anonymous visitor picks their clinic - subdomain, URL slug, or one deployment per clinic);
patients/phones are still a single global registry; consult/rx/vitals/notes/notices/meds/visit-QR/
kiosk/leads/print/exports/SSE are not yet clinic-scoped; the database is still SQLite (the Postgres
migration is a separate, large, mechanical rewrite, deliberately not attempted alongside this).

Next, per your priority order: the simplicity-first UI/UX consolidation.

## 8. Update - clinic URL slugs + extended isolation delivered

Since the last update: /clinic/:slug routing (exactly the /clinic/rao-family pattern requested) is
built and verified live with two real clinics on one running server - each resolving to its own
staff list via the routing cookie, with zero cross-clinic leakage. The URL/cookie is routing only;
every real authorization check still comes from the signed-in session's own clinic_id, independent
of it. Also closed along the way: new appointments were silently defaulting to clinic 1 regardless
of the doctor's real clinic (a real bug, now fixed); kiosk unlock now scopes its staff PIN search to
the unlocking clinic; patient records (registerVisit/savePatient/peopleOnPhone/patientCard) are now
clinic-scoped, so an identical phone+name at two clinics creates two separate records, not one
merged one. Commit `68cde41` on `v5-pivot`. 8 tenant-isolation tests now, full suite 131/131.

**Still not covered** (unchanged from §7's list, now more precisely scoped): consult/rx/vitals/
notes/uploads/notices/the visit-QR mechanism itself/leads/print/exports/SSE/the kiosk's own doctor
list and booking engine; the `phones` table is still a single global registry (patient login
itself doesn't yet disambiguate by clinic); the database is still SQLite.

### Codex handoff — tenant authentication and booking boundary (2026-11-29)

- Completed: separate phone credentials by `(clinic_id, phone)`; clinic-bound patient sessions, sign-in, family selection, PIN changes/resets, signup and OTP challenge/proof. A routing cookie identifies a sign-in clinic; an authenticated session controls authorization. Real-data clinics cannot redeem demo OTPs.
- Existing SQLite upgrade is transactional, preserves patient IDs and linked records, validates foreign keys, and revokes legacy patient sessions/QR handoffs. A phone credential is kept only when unambiguously from clinic 1; shared/other-clinic legacy numbers need a fresh PIN issued by that clinic or a supported verified OTP. This is not a Postgres migration.
- Staff sign-in matches the routed clinic, staff credentials expire server-side after 12 hours, and owner/desk/doctor permissions check the doctor's/patient's own clinic. Appointment detail, prescription issue checks, calendar/slots, kiosk doctor options, manual and patient/voice booking doctor selection, and printed token/clinic QR access have additional clinic boundaries. A multi-clinic server refuses the globally destructive demo reset.
- Tests: 136/136, including actual two-clinic HTTP adversarial cases and a legacy SQLite file migration/restart with linked records. No provider keys or real patient records used.
- **Still a release blocker:** finish the endpoint-by-endpoint tenant audit (consult, Rx, notes/vitals, reports, media, patient updates/notices, QR verification, SSE, voice actions, analytics, call lists, audit/export, leads), fix old physical clinic-table CHECK constraints and cross-clinic legacy inconsistencies, implement managed durable Postgres and tested backups, stronger authentication/real OTP and caregiver authorization. Validate provider cost, device/PWA and voice safety with fictional data before staging. Do not enable real clinic onboarding or deploy this branch to the existing demo solely because these tests pass. UI simplification and unified voice orchestrator remain pending.

## 9. Staff clinical access checks

Staff appointment detail and consultation routes now use the authenticated staff member’s clinic
when opening a visit. Recording sessions and staff prescription actions check clinic ownership
through the appointment. The vitals worklist is filtered by clinic, and the vitals write service
checks that the patient and visit belong together in that clinic. Staff access to uploaded files,
upload-open tracking, and prescription media now inherits the clinic check in patient authorization.

The HTTP regression uses two synthetic clinics. It checks same-clinic access, cross-clinic
rejections for the tested clinical routes, and clinic-specific vitals worklists. The full suite
passed 137 tests after consolidation. This slice requires no database migration and can be rolled back by reverting
the code change.

Remaining patient and staff access paths, exports, QR, SSE, and durable persistence remain open. The production demo was outside the test environment.

## 10. Tenant boundary continuation

The consolidated branch preserves the clinic-specific credential, OTP, session, and booking
upgrade from a020b8a. The next slices enforce clinic ownership in all three OPD export formats,
visit QR redemption and token lookup, direct check-in, cancellation and rescheduling, the callback
list and OPD tasks, staff alerts, staff and kiosk live events, staff voice lookup and pending
confirmations, and the owner overview and audit endpoints.

The staff-alert, audit, and telemetry changes add nullable clinic IDs to SQLite tables. Existing
single-clinic records can be attributed to that clinic. In multi-clinic databases, alerts with
linked records can recover ownership. Unattributed historical rows stay stored and are omitted
from clinic-facing responses. New staff audit entries record the authenticated actor's clinic
when available. SQLite rollback uses a pre-migration snapshot if schema reversal is required.

Verification uses synthetic two-clinic HTTP fixtures, an SSE delivery test, the existing
credential and SQLite upgrade tests, and the full application regression suite. The remaining
release scope includes a complete endpoint and service audit, durable database and protected
file storage with restore testing, real OTP and caregiver workflow validation, simplified role
workspaces, the unified voice experience, and PWA/device and clinical acceptance testing.

## 11. Patient device privacy and SQLite restore rehearsal

Patient records no longer persist to browser local storage. The patient app deletes old
record keys on startup and clears the active patient view on sign-out or session loss.
The service worker caches the public shell. Clinical API, print and media responses use
no-store headers. Staff, patient and kiosk live feeds recheck credentials before delivery
and on heartbeat. Newly uploaded documents are written with owner-only file permissions;
a failed database insert removes the file.

With the app stopped, the backup command snapshots SQLite and copies its referenced
uploads and prescription audio into a new directory. Restore creates a separate data
directory, verifies SQLite integrity and foreign keys, rewrites media paths and revokes
sessions, OTP challenges, kiosk devices and one-time handoff and visit codes.

```sh
node scripts/sqlite-backup.js backup /absolute/data/bharat.db /absolute/new-backup
node scripts/sqlite-backup.js restore /absolute/new-backup /absolute/new-restored-data
```

Pass the media root as the optional final backup argument if it differs from the database
directory. For a rehearsal, point a separate app instance at the restored directory through
`DATA_DIR` and `DB_FILE`. Keep the original directory for rollback and protect backup
bundles with the same access controls as the source data. This drill uses fictional data.
An independent-process booking test verifies that one contender wins a slot and that the
winning record survives a fresh database connection.

PostgreSQL runtime support, SQLite-to-PostgreSQL migration, durable protected media, caregiver
delegation, and the remaining production readiness milestones are still pending.

## 12. Legacy clinic upgrade and scheduling isolation

Existing SQLite clinic registries with the original single-clinic CHECK are rebuilt in
a transaction. Clinic IDs, settings, QR keys, indexes and referenced records survive.
The migration checks foreign keys and is safe to rerun. For rollback, restore the
pre-upgrade SQLite backup into a separate data directory.

Scheduling mutations use the actor's clinic when loading an appointment or block.
Appointment details, queue, and wait calculations reject legacy records whose linked
patient or doctor belongs to another clinic. Such records remain in the database for
reconciliation. The suite verifies a reopened legacy SQLite file, second-clinic
provisioning, and cross-clinic scheduling denials. All 143 regression tests passed.

Milestone 1 remains open for the remaining endpoint audit, PostgreSQL runtime and
migration, durable media, caregiver permissions, and staging verification.

## 13. PostgreSQL rehearsal, protected reports, staff and patient workflows

| Milestone | Delivered in this increment | Open acceptance work |
| --- | --- | --- |
| 1. Production foundations | The PostgreSQL rehearsal imports a read-only SQLite snapshot into a new schema, checks every copied row, preserves IDs and foreign keys, and empties session and temporary credential tables. PostgreSQL restarted successfully with the copied data. An optional private PostgreSQL report store uses clinic and patient ownership on every read. SQLite backup and restore can recover those report bytes into a separate data directory. Kiosk conversations and handoff status are bound to the authenticated clinic, and staff with a mandatory PIN change cannot use intake or kiosk privileges via the old PIN. | Clinical runtime still uses SQLite. Complete the PostgreSQL runtime adapter, database-level tenant integrity, remaining endpoint review, authenticated caregiver delegation, and a staging backup/restore and concurrent-booking rehearsal against the PostgreSQL runtime. |
| 2. UX consolidation | Staff desktop and mobile navigation use Today, Patients, Billing and More for clinic assistants and owners. Doctors retain Consult and Calendar. Patient search and the Billing worklist open the existing visit drawer. Staff can register a patient without a mobile number and print a token slip without app credentials. Unfinished registration forms stay in page memory. Secondary staff tools remain reachable. Patients have Home, Appointments, Care and Records with Notices in the header. | Consolidate the clinical and operational visit workspaces, simplify staff Today and owner reports, and measure routine workflow click budgets. |
| 3. Assistant | Waiting-room and patient controls use Bharat Doctor branding. Staff, patient and intake routes share spoken input handling and authenticated role dispatch while preserving existing clinical approval and confirmation rules. Typed entry remains available. Owners and assistants can query verified collections by payment date or outstanding balances across issued bills. | Providers, spoken clarification, shared action contracts, compound workflows and the full voice acceptance matrix remain open. |
| 4. Clinic and patient journey | The appointment screen exposes upcoming visits, QR controls, rescheduling and new bookings. Android browser-menu and iPhone share-sheet guidance are available, and notices retain their own accessible control. | Verify actual installation and the full workflow on Android Chrome and iPhone Safari. Complete consent and caregiver behavior and test the full return-visit journey. |
| 5. Quality and release | All 147 regression tests passed, including both PostgreSQL integration tests. Chromium exercised staff navigation at 1440px and 390px, patient search, the billing drawer, mobile patient navigation, assisted registration, and private report upload/read. iPhone and Android guidance was verified via user-agent emulation. The app and all test services were isolated from the existing deployment. | Complete role-by-role accessibility, clinical and native-language review, device tests, provider acceptance and staging performance verification before requesting release approval. |

### PostgreSQL rehearsal and rollback

Make an offline backup with the application stopped and use the bundled `bharat.db` as
the rehearsal input. Keep the bundle beside the imported schema for the referenced
local files. Set `BHARAT_MIGRATION_DATABASE_URL` to a dedicated non-production PostgreSQL
database, then run `node scripts/sqlite-to-postgres.js <snapshot> <new-schema>`.
The importer uses one database transaction, refuses an existing schema, preserves
the source file, and copies tables and indexes from the app's SQLite schema. The
rehearsal schema is disposable and does not change which database the running app uses.

Set `BHARAT_REPORT_DATABASE_URL` only on an isolated instance to store new uploaded
documents in a dedicated PostgreSQL database. Existing files are still read from local
protected storage. For backup, provide the same report database connection so the
offline backup can package referenced report bytes with the clinical snapshot.
Restoring a bundle rewrites those references to protected files in the new data directory.
Use `BHARAT_MIGRATION_DATABASE_URL` with `npm test` to run the PostgreSQL integration tests
against an isolated database. They create and remove their own disposable schemas.

## 14. Scaler hackathon candidate 1

The [release evidence and rollback](HACKATHON_RELEASE.md) records the frozen no-key
candidate, clean application startup, complete fictional OPD acceptance and 148
passing regressions. The same tag contains the video and pitch PDF. The demo reset
now removes dependent billing records before clearing appointments. External
microphone and generated speech verification and the hosted release remain open.
