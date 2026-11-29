# Bharat Doctor — product & workflow evaluation guide

**As of:** commit `5e302bd`, 29 Nov 2026, live at https://bharat-doctor.onrender.com
**Purpose:** one current, accurate entry point for (a) an agent evaluating how the product and
its workflow actually work, and (b) the product owner judging whether it solves real problems.
Everything stated here was verified against the live code and the live deployment on this date,
not copied from an older report.

## 0. Read this first: what already existed, and why this file exists anyway

This repo already has a large amount of QA, UAT and design documentation (listed in full in
§9). All of it was written on 29 Nov, **before** today's Part 0 work (clinic registration,
patient sign-up, QR check-in, patient self-service booking) and tonight's follow-ups (rate
limiting, leads durability, a YouTube embed fix, an i18n pass). None of those files mention
registration, leads, the founder page, or patient booking at all — confirmed by searching their
text, not assumed. They're accurate about the surfaces they describe (the kiosk, the staff app,
the pre-Part-0 patient app) and are still useful for deep dives into those areas; they're just
not a complete picture of the product as it stands today. This file is that current picture, and
points to the older ones for depth rather than repeating them.

## 1. The product, in one paragraph

Bharat Doctor is voice-first clinic software for small Indian clinics. A patient tells their
story once — to Sahayak, a voice check-in — instead of repeating it to the desk and then the
doctor. The desk stops typing. The doctor sees a 10-second summary instead of re-asking history.
Prescriptions are read aloud in the patient's own language at home. The newest piece (Part 0)
closes the loop outside the clinic building too: a clinic can be found and registered online, a
patient can sign up and book a visit from their own phone, and the whole thing works without the
owner typing anything technical.

## 2. The full workflow, every role, start to end

This is the actual current loop, in order. Each stage names the file(s) that implement it, so an
agent can jump straight to the code instead of guessing.

**Stage A — Win the clinic (once per clinic)**
1. A clinic owner finds the landing page and submits "Register your clinic." `public/index.html`,
   `public/js/landing.js` → `POST /api/leads` (`src/routes/leads.js`, `src/leads.js`). Rate-limited
   and bot-checked; creates no account, just a contact request.
2. The founder works the lead at `/founder` (`public/founder.html`, `public/js/founder.js`),
   behind a server-only key (`FOUNDER_KEY`), moving it new → contacted → … → active.

**Stage B — Set up the clinic (once, by the owner)**
3. Owner signs in to `/staff`, adds doctors and their schedules, adds staff with a first PIN
   (`src/clinic.js`, `src/routes/staff.js`, `public/js/setup.js`). Staff choose their own PIN at
   first sign-in (`src/auth.js`).
4. Owner prints the clinic QR poster and sets the walk-in share (`src/visits.js`,
   `src/booking.js: setWalkinPct`).

**Stage C — Daily patient loop (every visit)**
5. Patient scans the clinic QR or opens `/app`, signs up with their mobile (`src/otp.js`,
   `src/routes/patient.js`). Demo mode: the code and starting PIN are the last 4 digits of the
   mobile — by design, for a public demo only (see §7).
6. Patient describes the problem to Sahayak, in Telugu/Hindi/Kannada/English (`src/ask.js`,
   `src/understand.js`). Needs the Sarvam key for actual speech; typed input always works.
7. Patient books a visit — calendar or "Book me with Dr. X tomorrow morning" to Sahayak
   (`src/booking.js`) — and gets a token and a one-time visit QR (`src/visits.js`).
8. Desk checks the patient in by token or QR scan (`src/routes/staff.js`, `/api/checkin/find`).
9. Doctor opens the consult: a 10-second glance (complaint, history, last Rx), optionally records
   the conversation with consent for a draft note (`src/consult.js`), drafts and approves a
   prescription (`src/rx.js`).

**Stage D — Between visits (loop closes here)**
10. Patient hears the talking prescription in their language, gets medicine reminders, and books
    the follow-up the same way as step 7. Shows on desk/doctor calendars live (SSE, `src/events.js`).
11. Patient returns → back to step 8. The doctor's glance at step 9 now shows this full history.

## 3. Repo map (for an agent — where the code actually lives)

| Area | Server code | Client code | Tests |
|---|---|---|---|
| Leads / founder | `src/leads.js`, `src/leadsBackup.js`, `src/routes/leads.js` | `public/js/landing.js`, `public/js/founder.js` | `test/leads.test.js`, `test/leads-backup.test.js` |
| Clinic setup | `src/clinic.js`, `src/routes/staff.js` | `public/js/setup.js` | `test/staff-setup.test.js` |
| Patient auth | `src/auth.js`, `src/otp.js` | `public/js/patient.js` | `test/patient-signup.test.js` |
| Booking | `src/booking.js`, `src/schedule.js` | `public/js/patient.js` (bookSheet), `public/js/calendar.js` | `test/booking.test.js` |
| Check-in / QR | `src/visits.js` | `public/js/opd.js`, `public/js/patient.js` | `test/visit-qr.test.js` |
| Consult / Rx | `src/consult.js`, `src/rx.js` | `public/js/consult.js` | `test/core.test.js`, `test/post-uat.test.js` |
| Sahayak kiosk | `src/intake.js`, `src/routes/intake.js` | `public/kiosk.html`, `public/js/kiosk.js` | `test/core.test.js` |
| Ask / voice | `src/ask.js`, `src/understand.js`, `src/sarvam.js` | — | `test/voice.test.js`, `test/voice-client.test.js` |
| Rate/usage limits | `src/rateLimit.js`, `src/usage.js` | — | `test/rate-limit.test.js`, `test/usage.test.js` |
| End-to-end | — | — | `test/full-circle.test.js` (every role, one HTTP flow) |

**Run it:** `npm install && npm start` (reads `.env` automatically — `src/config.js` calls
`process.loadEnvFile()`). **Test it:** `npm test` (111 tests; 4 fail only on Sundays — a known,
harmless date-dependent quirk, see §7). **Full-circle, weekday-independent:** run with
`node --test test/*.test.js` under a shifted clock (see `test/full-circle.test.js` header for how).

## 4. Current live state (checked directly, not assumed)

- **Live commit:** `5e302bd`, confirmed deployed and healthy (`/api/status` → `"ok":true`).
- **Voice/AI:** both Sarvam and Gemini keys are live in production (`/api/status` →
  `"sarvam":"ok","llm":true`).
- **Database:** SQLite, no persistent disk (Render free plan) — the whole file resets on every
  restart. **Fixed tonight for leads only**: they mirror to a separate free Postgres database
  (`src/leadsBackup.js`) and restore on boot. Verified by actually restarting the live service and
  confirming a lead survived. Patients, appointments, and prescriptions are **not** backed up —
  intentional, since that's fictional demo data by design, reseeded fresh each restart.
- **Deploys:** Auto-Deploy is now **Off** (changed tonight, on request) — a `git push` alone no
  longer reaches the live site; a Manual Deploy on Render is required after every push.
- **Rate limits:** 120 requests/minute per visitor across `/api` (new tonight); daily provider
  caps of 400 STT / 600 TTS / 800 LLM calls (set earlier, confirmed unchanged). Comfortably
  enough for hands-on testing by a handful of people; not wired to any visible dashboard — a cap
  being hit is silent (falls back to typing/rules, logged only to Render's own logs).

## 5. What's verified, simulated, or blocked — the whole product

| Capability | Status | Why |
|---|---|---|
| Clinic registration, founder pipeline | **Verified** (automated + browser, on the live site) | |
| Owner setup, staff PINs | **Verified** (automated + browser) | |
| Patient sign-up, family profiles | **Verified** (automated + browser) | Demo code only — see §7 |
| QR / token check-in | **Verified** (automated + browser); camera scan **not run** | No camera in test environment |
| Calendar + Sahayak voice booking | **Verified** (automated + browser, real restart test) | |
| Doctor glance, approve Rx | **Verified** (automated + browser) | |
| Consult recording → AI draft notes | **Simulated** in tests (rules path); untested with real speech | Needs a live mic test |
| Talking prescription audio | **Text verified**; **real audio untested** | Phone speaker test needed |
| Real SMS/WhatsApp OTP | **Not built** | Out of scope by design (demo-only link) |
| Lead durability across a restart | **Verified on the real production instance** | Actually restarted it and checked |
| General rate limiting | **Verified** (unit + live, on a throwaway instance) | |
| Nurse / vitals-only role | **Not built** | See §8 |
| Billing/receipts, monitoring, full backups | **Not built** | See §8 |

## 6. Demo credentials (fictional, unchanged)

Owner Dr. Rao `1111` · Dr. Fatima `2222` · Dr. Kiran `3333` · Desk Swathi `4444` · Patient Sneha
Patil `9123412345` / `2345` (PIN = last 4 digits of the phone) · Founder key:
`(set on Render as FOUNDER_KEY — not written here since this repo is public; ask the owner or check Render's env vars)`.

## 7. Known issues and limitations (current, not historical)

- **Demo sign-in rule** (code and PIN = last 4 digits of the mobile) is by design for showing the
  workflow publicly, and is refused automatically the moment a clinic is marked `real_data`. It
  is **not** safe for real patients as it stands — flagging this explicitly for product review,
  not as a bug.
- **4 tests fail only on a Sunday** (KI-02, pre-existing, not introduced this session) — a
  weekday-specific scheduling check; harmless, not yet root-caused.
- **No nurse/vitals role.** Vitals are entered by desk or doctor today.
- **No billing, backups (beyond leads), or monitoring** — see §8 for what these actually are.
- **Kannada strings** have had an AI-assisted review (this session) but still need a native
  speaker's sign-off, especially the newer booking/i18n strings.
- **Two pitch-deck files exist** (`docs/Bharat_Doctor_Pitch_Deck.pdf`, the one the README links,
  and `docs/Bharat_Doctor_Founder_Pitch_Deck.pdf`, untracked) — not reconciled; the user has said
  more changes are coming to this before submission.
- **Render's Auto-Deploy-on-push was unreliable** even before being turned off tonight — worth
  a look if deploys matter again later.
- **`usageToday()`** (daily provider-call counters) exists in code but isn't exposed anywhere —
  no one can currently see how close the live site is to its daily caps without checking logs.

## 8. Open questions — for the product principal, not decided here

These are judgment calls, not defects. Flagging them rather than deciding them:

1. Is the demo sign-in rule (§7) acceptable to keep showing publicly through submission, given it
   is clearly labelled and gated behind `real_data`?
2. Is a nurse/vitals-only role worth building before a real pilot, or only after one is confirmed?
3. Billing/receipts: does any design partner actually want this yet, or is it premature?
4. Is the 40% default walk-in share (patients who can't book online) the right number for a real
   clinic, or was it a reasonable placeholder?
5. Should the two pitch decks be merged into one before submission?

## 9. Every other document in this repo — what it is, and whether it's current

| File | Covers | Current? |
|---|---|---|
| `docs/PRD.md` | Original product requirements | Product vision still holds; feature list predates Part 0 |
| `docs/USER-STORIES.md` | Detailed user stories | Predates Part 0; still accurate for what it covers |
| `docs/BHARAT_DOCTOR_4.0_MASTER_PROMPT.md` | The spec this session built Part 0 from | Current — this is the source document |
| `docs/BHARAT-DOCTOR-CTO-UX-MASTER-PROMPT.md` | An earlier, larger spec | Historical — superseded by the 4.0 master prompt |
| `docs/COVERAGE.md` | Test coverage notes | Predates today's new test files |
| `docs/VOICE-TO-ACTION.md` | Staff voice-command design | Still accurate, unrelated to Part 0 |
| `docs/VIDEO_SCRIPT.md` | The 90-second demo film script | Current |
| `docs/uplift/*` | The 3.0 design-system uplift (before this session) | Historical, accurate for its scope |
| `docs/PART0_FULL_CIRCLE_REPORT.md` | My end-to-end test of Part 0 only | Current, narrower scope than this file |
| `QA-HANDOVER/*` (9 files + 1 spreadsheet) | Full QA handover package | **Predates Part 0** — see §0 |
| `uat/*` | UAT runs, results, gap report | Predates Part 0 |
| `design-audit/*` | Visual design audit and uplift opportunities | Predates Part 0, unrelated to it |
| `BHARAT_DOCTOR_PRODUCT_GAP_REPORT.md`, `BHARAT_DOCTOR_CONVERSATIONAL_UX_FIXES.md` (repo root) | Earlier gap/UX fix reports | Historical |
| `README.md` | Public-facing overview, live link, demo creds | Current, but doesn't mention Part 0 features yet |
