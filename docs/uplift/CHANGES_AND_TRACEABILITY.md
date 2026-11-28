# Bharat Doctor 3.0: changes and traceability

Branch `uplift/3.0`, cut from `main` at `f2c037d` (the submitted build). `main` and the live demo link are unchanged.
Session date: 28 Nov 2026, 23:00–00:30 IST. Fictional seed data only; no real patient data was used.

**Status key:** *Fixed + verified* (code change plus test or screenshot evidence) · *Improved* (partial) · *Verified, no change* (already correct) · *Blocked* (needs a person, device, payment or decision) · *Deferred* (not started; reason given).
**Evidence key:** **R** = reproduced independently in this session · **A** = reported in the design audit · **N** = new finding this session · **P** = request from the 3.0 brief.

## 1. Findings and changes

| ID | Source | Finding / request | Evidence and root cause | Change (files) | Status | Tests / evidence |
|---|---|---|---|---|---|---|
| U-01 | N, R | **The Sarvam account is out of credits** (`402 insufficient_quota_error`). Every speech-to-text and text-to-speech call fails, locally and on the live link. | Server log: `Sarvam TTS 402: No credits available`. The live `/api/intake` reply had no audio. Prescription voice notes end in `failed`. | None in code: this needs a top-up by the account owner. | **Blocked (payment, user action)** | Server log; live check 28 Nov 23:55 IST |
| U-02 | N, R | When the provider is exhausted, the app kept advertising voice and failed on every turn. | `keys.sarvam` only checked that a key was *present*, not that it could be used. | `src/config.js`: a provider that answers 401/402/403 is marked unavailable for 10 min and rechecked afterwards. `keys.sarvam` became a getter; new `providerState()`. `src/sarvam.js`: `checkAccount()`. `server.js`: `/api/status` reports `providers` and no longer lists a paused key as "missing". `public/js/kiosk.js` and `command.js`: on `key_not_set` they switch to typing in the same session. `public/index.html`: "Voice paused: typed mode". | Fixed + verified | `test/provider.test.js` PROVIDER-001/002. Against the real provider: status flips to `unavailable (credits used up)` |
| U-03 | P (A2), R | The prescription audio pipeline, traced end to end. | Approve → deterministic template text, version and language (`rx.js`) → `/rx/:id/voice` polling → `/rx/:id/audio` with Range support, `private, no-cache`, owner-scoped. Generation failed **only** because of U-01. The patient player already falls back (`fallbackVoice`: unavailable / failed / offline). | None needed beyond U-02. | Verified, no change; **playback Blocked by U-01** | API trace; `09-patient/visits-player-375.png` |
| U-04 | P (A1), A, R | Consultation recording: "Stop & generate draft" ran generation even with nothing transcribed (server 400, then a "failed" state). The stopped empty state was a dead end with a disabled "Save & generate draft". | `recFinish` always called `recGenerate`. There was no guard against double generation. | `public/js/consult.js`: generate exactly once, only if speech was transcribed. A re-entry guard in `recGenerate`. Honest empty state ("No speech was picked up… Nothing was saved") with **Record again / Write notes instead / Discard**. The button reads "Generate draft" (the recording is already saved). New `recWrite` focuses the manual note. | Fixed; **live-voice path Blocked by U-01** | Unit suite 59/59; screenshot `06-doctor/recording-stopped-ready-to-generate-1440.png` |
| U-05 | P (A4), A, R | The badge said "Vitals done" while the glance said "Not taken yet". | Status `vitals` means *past the vitals step*. Readings can be absent: the seeded kiosk patient Arjun has none, and the desk may skip vitals. The label implied a measurement. | `public/js/core.js`: the label is now **"Ready for doctor"**, matching the OPD lane. Vitals presence stays shown separately in the glance. | Fixed + verified | Screenshot `06-doctor/consult-glance-1440.png` |
| U-06 | N, R | The signed-in user's initials in the sidebar were unreadable (grey `#526176` on a coloured circle). | `.rail .me span` overrode `.avatar` colour. Pre-existing. | `public/css/staff.css`: `.rail .me .avatar { color:#fff }` | Fixed + verified | Computed style checked in the browser |
| U-07 | P (A4), A | Role avatar colours were inconsistent between the sign-in list, the PIN screen and the sidebar. | Hard-coded hex on the list; default primary elsewhere. | `public/js/staff.js`: `roleColor()` used on all three (desk = violet, owner = primary, doctor = info). | Fixed + verified | `02-staff-signin/*` |
| U-08 | P (B1) | Blue-and-white design system 3.0 tokens. | Teal brand `#076B66` and teal-tinted neutrals across the CSS, HTML meta, manifests, the icon and inline JS. | `base.css` tokens per the brief (verified by contrast). 54 distinct hex literals mapped mechanically, so no teal-tinted neutrals remain. Added `--primary-pressed`, `--ai*`, type, spacing, radius, motion and z-index scales. Theme colour and manifests set to blue. **Doctor identity colours kept** (Dr. Rao stays teal: identity, not brand). | Fixed + verified | `DESIGN_SYSTEM_3.0.md` contrast table; 94 after-screenshots |
| U-09 | P (B3) | Staff sign-in: white-first, no large saturated gradient. | Full-height teal gradient panel. | `public/css/staff.css` `.signin-brand*`: soft blue to white, ink text, blue icons. | Fixed + verified | `02-staff-signin/signin-1440.png` |
| U-10 | P (§3, B3) | Demo PINs shown on public entry pages. | Always rendered on the landing page and on sign-in. | `DEMO_MODE` (default `1` = fictional demo clinic). `/api/status` and `/api/public/clinic` expose `demo`; the landing demo block and sign-in PIN hint render only when `demo` is true. Documented in `.env.example` and `docker-compose.yml`. | Fixed | Manual check: `demo:true` locally |
| U-11 | P (D) | Voice states not distinct after the retheme (blue brand vs blue listening). | Idle and listening were both blue; "thinking" was teal. | `kiosk.css`: listening = deep blue plus a live level ring; thinking = indigo breathing; speaking = sky blue plus halo. The state is also given in text (`.k-state`), not colour alone. | Improved | `08-kiosk/talk-consent-*-768.png` |
| U-12 | P (C5), A | The floating Ask button covered "Print / PDF" on a visit card at 375 px. | Centred ghost button under a bottom-right FAB. | `patient.js` and `app.css` `.p-print`: left-aligned. | Fixed + verified | `09-patient/visits-player-375.png` |
| U-13 | P (landing) | Brand promise on the landing page. | — | Kicker: "You speak. Care begins. · For small clinics in India". The headline "Tell your story once." is kept. | Fixed | `01-landing/*` |
| U-14 | A (D1) | `print.css` missing. | — | Fixed earlier (`e0b801d`); rethemed now. | Verified | `10-print/*` |
| U-15 | A (D2) | Double-escaped "Save &amp; generate draft". | — | Fixed earlier; that label is now "Generate draft". | Verified | — |
| U-16 | A (D3) | The mic was suggested when voice was unavailable. | — | Fixed earlier; now also triggers at runtime when the provider pauses (U-02). | Verified | `11-fallback-no-keys/*` |
| U-17 | N | The UAT runner depends on the time of day: 5 calendar/queue cases fail after clinic hours. | The run at 23:18 IST found all of today's slots elapsed (BD-010, 019, 023, 105, 116), with BD-018 and BD-122 blocked as a result. The same cases passed in daytime runs (`results-post.json`). | None (test harness). | **Not a product regression, rerun required** in clinic hours | `uat/results-baseline3.json` |
| U-18 | P (C6) | Caregiver access. | A shared phone and PIN cannot tell people apart (BD-144/145/146/153). | None. | **Blocked: authorisation and consent decision** | See PILOT_GATES |

## 2. Deferred from the brief (not started), with reasons

The brief covers weeks of work. This session put correctness, safety, honesty under provider failure and the visual identity first. These items were not attempted, and none is claimed:

- **C2–C4 deeper restructuring:**
  - Priority worklist redesign.
  - Registration drawer progressive disclosure.
  - Calendar elapsed-slot collapse.
  - Pinned focused doctor workspace and a pre-approval issue summary with jump links. The existing red "missing field" flags and server-side blockers are kept.
- **C5:** Easy view preference.
- **C7:** Owner metric denominator definitions on every tile.
- **C7:** Audit human-readable summaries.
- **D:** A unified voice component shared across all surfaces. Patterns are aligned by token, not yet by component.
- **E:** Performance measurement before and after.
- **E:** A 200% zoom and screen-reader pass.
- **E:** Reduced-motion audit beyond the existing `prefers-reduced-motion` rule.
- **B2:** Consolidating 245 inline `style=` attributes and 27 font sizes onto the new scales. The scales exist; migration is incremental.

## 3. Routes and states inventory (from code, checked in this session)

- **Public:** `/` (landing) · `/kiosk` · `/staff` · `/app`.
- **Print:** `/print/rx/:id` · `/print/slip/:id` · OPD export.
- **Staff views** (`public/js/staff.js` `VIEWS`): Today (owner) · OPD Command Center · Calendar (day and week) · Vitals Mode · Consultations (queue, consult, recording, Rx) · Queue · Call list · Export · Audit log · Clinic setup.
- **Kiosk screens:** locked · welcome · talk (consent, phone, read-back, person, problem, medicines, doctor) · keypad · typed form · urgent · booked + QR · help.
- **Patient:** login · first PIN · who-picker · Today · Medicines · Visits (player) · Notices · Ask sheet.
- **States captured:**
  - Loading, empty, error (wrong PIN, offline banner)
  - No key (`11-fallback-no-keys`)
  - Provider paused (new; by API)
  - Unauthorised (UAT BD-1xx)
