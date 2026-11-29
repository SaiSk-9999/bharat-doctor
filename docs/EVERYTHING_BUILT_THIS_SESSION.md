# Bharat Doctor — everything built in this session

A complete, chronological account of the work covered in this conversation: what existed before,
what was built, what broke and was fixed, and what was shipped to the live site. Companion to
`docs/PRODUCT_EVALUATION_GUIDE.md` (the current structural reference) — this document is the
story of how it got there.

## Starting point

Before this session, Bharat Doctor already had: a waiting-room voice kiosk (Sahayak), a staff
app for desk/doctor/owner, and a patient web app — all built in earlier work (versions 2.0–3.0,
documented in `docs/uplift/` and `QA-HANDOVER/`). What it did **not** have: any way for a new
clinic to find the product, register interest, sign up a patient from their own phone, let a
patient book their own visit, or check in by QR code. That gap is Part 0.

## Part 0: the missing front half of the product

Built in six steps, from `docs/BHARAT_DOCTOR_4.0_MASTER_PROMPT.md`'s plan, approved one at a time:

1. **Clinic leads + landing page** (`src/leads.js`, `src/routes/leads.js`, `public/js/landing.js`,
   `public/founder.html` + `public/js/founder.js`). A public "Register your clinic" form with bot
   checks and rate limits (5/IP/hour, 200/hour total), and a founder lead-pipeline page
   (new → contacted → … → active) behind a server-only key.
2. **Owner-created staff.** Owners add doctors and staff with a first PIN; staff choose their own
   PIN at first sign-in (`src/auth.js`, `src/clinic.js`). Changed mid-build on your correction: the
   owner sets a starting PIN, not the full sign-up flow originally planned.
3. **Patient sign-up, OTP, PINs** (`src/otp.js`, `src/auth.js`, `src/routes/patient.js`). Changed
   twice on your instructions mid-build: the demo OTP became the patient's own last-4-digits (not
   a separate fixed code), and the starting app PIN became the same last-4-digits for everyone,
   with no separate PIN step at sign-up — both refused automatically once a clinic is marked
   `real_data`.
4. **QR + token check-in** (`src/visits.js`). A clinic QR (poster, regenerable) and a per-visit QR
   (opaque, expires at day's end) the desk scans or the patient reads out as a token number.
5. **Booking + Sahayak voice booking** (`src/booking.js`). A 14-day calendar, a configurable
   walk-in share (default 40% of each session held back from online booking), cancel/reschedule
   before check-in, and Sahayak proposing real free slots by voice that only book after an
   explicit tap-to-confirm — built and tested as `src/ask.js`'s `case 'book'`.
6. **Full-circle test** (`test/full-circle.test.js`) — every role, one HTTP flow, a controlled
   clock: QR → sign-up → describe problem → book → check in → doctor sees it → approve Rx →
   patient hears it → books the follow-up → returns, history intact. Result written up in
   `docs/PART0_FULL_CIRCLE_REPORT.md`: everything passed except what needs the Sarvam/Gemini keys
   (speech, AI notes) or a real device (camera scan, phone audio playback) — those were marked
   simulated or blocked, not claimed as working.

Two defects were found and fixed during that full-circle test: a check-in QR card that kept
saying "show this at the desk" after the patient was already checked in, and the doctor's glance
mislabelling a complaint typed in the patient app as if the desk had typed it.

## Going live

Part 0 was committed, then pushed and merged to `main` (it had never reached GitHub before — the
first "Deploy latest commit" click you did only redeployed the old pre-Part-0 code, because
nothing new had been pushed yet). Then, in order:

- **The YouTube demo film was broken on the live site** (Error 153). Cause: the site's
  `Referrer-Policy: same-origin` header meant no referrer reached the cross-origin YouTube
  player at all. Fixed with `referrerpolicy="origin"` on just that one iframe — verified playing,
  captions and all, on the real production domain.
- **A general rate limiter was added** (`src/rateLimit.js`): 120 requests/minute per visitor
  across `/api`, on top of the narrower existing limits (OTP, leads, login guesses). Verified
  against a live running copy, not just unit tests.
- **The founder key** (`(set on Render as FOUNDER_KEY — not written here since this repo is public; ask the owner or check Render's env vars)`) was generated and added to Render, and the
  `/founder` page confirmed working on the live site (previously 404, since the feature had never
  been deployed).
- **The database durability gap was found and fixed.** Render's free plan has no persistent disk
  — every restart (redeploy, or just the free instance sleeping and waking) wipes the whole
  SQLite file, including real "Register your clinic" leads, not just the fictional demo data.
  Fixed with a free ($0/month, expires 29 Dec 2026) Postgres database on the same Render account:
  leads mirror there after every write and restore on boot if the local table is empty
  (`src/leadsBackup.js`). **Proved on the real live site**, not simulated: submitted a test lead,
  actually clicked "Restart service" on the production instance, and confirmed the lead survived
  — the exact failure this was meant to fix, reproduced and shown fixed.
- **Render's Auto-Deploy was turned off** (on request) — every deploy from here on is manual.
- **A language review pass** turned up two real issues in the Telugu/Hindi/Kannada strings added
  this session (a redundant doubled "confirm" verb in Sahayak's main booking line, and an
  overlong Telugu "Closed" label that would've overflowed its UI chip) — both fixed and deployed.
  Everything else held up on review; still needs a native speaker's final sign-off, not just AI
  review.

## What was explicitly decided not to build (your calls, not oversights)

- Real SMS/WhatsApp OTP — demo-only on purpose, for showing the workflow, not real patients yet.
- A nurse/vitals-only staff role — explained what problem it would solve (role/audit accuracy for
  clinics with a dedicated vitals-taking person); recommended skipping for the hackathon.
- Billing/receipts, full database backups beyond leads, and operational monitoring — explained in
  plain terms what each actually is; none affect hackathon judging, left for after a real pilot.
- Camera-based QR scanning and real-device audio playback — acknowledged as untested; you're
  testing those yourself.

## Current state (verified, not asserted)

- **Live:** https://bharat-doctor.onrender.com, commit `5e302bd`, both provider keys live and
  working in production.
- **Tests:** 111 total; 107 pass normally (4 fail only on Sundays, a pre-existing known quirk);
  111/111 pass under a weekday-shifted clock.
- **Database:** SQLite (ephemeral) + a free Postgres mirror for leads only, proven durable across
  a real restart.
- **Everything above was checked directly** — against the running code, the live deployment, or
  both — rather than assumed from what was written earlier in the build.

## Where to look next

- `docs/PRODUCT_EVALUATION_GUIDE.md` — the structural reference: full role-by-role workflow, repo
  map, verified/simulated/blocked table, open questions for product review.
- `docs/PART0_FULL_CIRCLE_REPORT.md` — the detailed Part 0 test report.
- This file — the narrative of how it all happened.
