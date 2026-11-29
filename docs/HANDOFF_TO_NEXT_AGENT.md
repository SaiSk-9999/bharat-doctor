# Handoff: continue Bharat Doctor 5.0 from here

**Repo:** https://github.com/SaiSk-9999/bharat-doctor
**Branch to work on:** `v5-pivot` (checked out at commit `55e54b5`)
**Do not touch:** `main` branch, or the live site at bharat-doctor.onrender.com. Render only ever
deploys from `main`, so nothing on `v5-pivot` is live anywhere — it only exists on GitHub and in
local test runs. Keep it that way until explicit release sign-off.

## What this project is

Bharat Doctor: voice-first clinic software for small Indian clinics, originally built for a
hackathon (fictional demo data, single clinic). The product owner has approved a pivot to a real
multi-clinic SaaS product. Two source documents are the actual contract for this work — read both
in full before changing anything:

- `docs/BHARAT_DOCTOR_4.0_MASTER_PROMPT.md` — the original hackathon-era spec (context only).
- The 5.0 master prompt and migration blueprint the product owner supplied directly (ask them for
  these two files if they're not already in your context — they define the product principles,
  the non-negotiable UX rules, the interaction-budget targets, the billing design, the phased
  delivery order, and the acceptance gates). If you don't have them, **stop and ask for them before
  proceeding** — do not guess at scope.

## What's already built, verified, on `v5-pivot` (not asserted — actually tested and, where noted,
checked live on a running server)

1. **Phase 0 baseline** — the 4 "Sunday-only" test failures were real bugs in test fixtures (the
   demo seed only books doctors on weekdays they work; some tests assumed an appointment existed
   "today" regardless). Fixed properly, not worked around.
2. **Lightweight visit-based billing** (`src/billing.js`) — draft → issue (immutable, receipt
   number) → payment → independently verified before counting as collected → void/refund as a
   reversal, never a delete. A bill never blocks the clinical visit.
3. **Multi-clinic tenant model** — `clinic` is a real multi-row registry; `doctors`, `staff`,
   `patients`, `appointments`, `bills` all carry `clinic_id`. Every function that touches an
   existing row takes the caller's own `clinic_id` (from their authenticated session, never a
   client-supplied value) and enforces it in the query itself — a cross-clinic guess reads as
   "not found", never "forbidden".
4. **Clinic URL slugs** — `/clinic/:slug`, `/clinic/:slug/staff`, `/clinic/:slug/app`,
   `/clinic/:slug/kiosk`. A plain routing cookie says which clinic's public sign-in screen to
   show; it is **never** used for authorization — every real permission check comes from the
   signed-in session's own `clinic_id`, independent of the cookie. Verified live: provisioned a
   second real clinic, confirmed each slug showed only its own staff, zero leakage, on one running
   server.
5. Kiosk unlock and patient records (`registerVisit`/`savePatient`) are now clinic-scoped too.

**131/131 tests pass**, both on the real clock and a weekday-shifted clock (`npm test`; see
`test/*.test.js` for the shift-clock pattern used in CI-style runs).

## What is explicitly NOT done yet — named, not hidden

This is the real list. Do not assume anything here is "probably fine" — it was deliberately left
for the next pass:

- **Not clinic-scoped at all:** consult sessions, prescriptions, vitals, notes, uploads, notices,
  the visit-QR check-in mechanism itself, leads, print routes, exports, SSE events, and the
  kiosk's own doctor list/booking engine (a multi-clinic kiosk would currently offer every
  clinic's doctors).
- **`phones` is still one global registry.** Patient login does not yet disambiguate by clinic —
  the same phone number can't yet have independent logins at two different clinics.
- **Database is still SQLite**, still ephemeral on Render's free plan. The Postgres migration is
  a separate, large, mechanical rewrite (every query helper in `src/db.js` is synchronous today —
  switching means threading `async`/`await` through essentially the whole codebase). Tenant
  correctness does not depend on which engine stores the data, which is why isolation was
  sequenced first.
- **No admin UI for provisioning.** `createClinic()` exists and has one founder-only route
  (`POST /api/founder/clinics`), but there's no UI for it, and a newly provisioned clinic's first
  owner/staff still has to be inserted by hand (no onboarding flow).
- **UI/UX redesign has not started.** Still the original dashboard-heavy staff app. The 5.0
  master prompt's simplicity-first redesign (4-nav-item rule, role-specific minimal workspaces,
  interaction-budget targets) is entirely pending.
- **The unified Bharat Doctor voice assistant has not started.** Three separate systems still
  exist today: `src/intake.js` (kiosk), `src/actions.js` (staff voice-to-action), `src/ask.js`
  (patient Ask). Not yet unified behind one shared orchestrator/action contract.
- **Patient PWA / continuing-care journey improvements have not started.**
- **Full security, integration, and usability testing has not been done** beyond what's listed
  above. No real-device testing, no native-language review, no accessibility pass, no two-tenant
  IDOR sweep across the unscoped areas listed above.

## Read these before starting, in this order

1. `docs/BHARAT_DOCTOR_5.0_MIGRATION_MAP.md` — the full As-Is → 5.0 map, baseline test results,
   risk list, and phase plan, kept updated after every slice (§7 and §8 are the latest entries;
   read the whole thing, not just the end).
2. `docs/EVERYTHING_BUILT_THIS_SESSION.md` — narrative of the hackathon-era build (Part 0), for
   context on what existed before the 5.0 pivot.
3. `docs/PRODUCT_EVALUATION_GUIDE.md` — role-by-role workflow and repo map (written before the
   5.0 pivot started — treat its "current state" sections as describing `main`, not `v5-pivot`).
4. The 5.0 master prompt and migration blueprint themselves (get these from the product owner if
   not already supplied).

## Working rules carried over from this session — keep following them

- Work only on `v5-pivot` (or a branch from it). Never push to `main`, never trigger a deploy.
- Every change: implement, then actually run the tests (`npm test`), then say the real result.
  Never report a test as passing without running it.
- When you add tenant-isolation logic, prove it with an adversarial test (two clinics, confirm
  neither can see/edit/touch the other's data by any path) — follow the pattern in
  `test/tenant-isolation.test.js` and the adversarial test inside `test/billing.test.js`.
- Prefer verifying live (spin up a throwaway local instance with its own `DATA_DIR`, exercise the
  real HTTP routes, tear it down after) over trusting unit tests alone for anything
  security-relevant — that's how the slug routing and kiosk scoping above were actually proven,
  not just asserted.
- Never commit a real secret (API key, founder key, database URL) into any file. If you generate
  one, hand it to the user in chat only, or set it directly as an environment variable — never
  write it into a tracked file, even on this branch.
- Don't claim "complete" or "production ready" for anything until the explicit list above is
  actually closed and verified, not just planned.

## Suggested next step

Continue the tenant-isolation sweep into consult/rx/vitals/notes/uploads (the next item named
above), since the product owner's stated priority order puts "completely isolated, permanently
stored clinic records" as a non-negotiable milestone alongside the UI simplification — don't start
the UI work with isolation still partially done unless the product owner explicitly reprioritizes.
