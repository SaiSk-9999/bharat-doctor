# Build report: story coverage, evidence, decisions

Status as of 28 Nov 2026 (Round 2 build). Legend:
- **✅ Verified**: exercised end to end (UI, API or automated test), with evidence noted.
- **🟢 Built**: implemented and reviewed; not separately exercised.
- **🟡 Partial**: works, with a stated gap.
- **⏭ Deferred**: finale scope, not built.

Automated tests: `npm test` → **15 passing** (`test/core.test.js`).

## Story coverage
| Story | Status | Evidence / notes |
|---|---|---|
| US-1.1 Clinic profile | ✅ | Clinic name on staff, kiosk, app, slip and prescription; logo upload in Setup |
| US-1.2 Add doctors | 🟢 | Setup → Doctors (add, edit, deactivate); deactivated doctors refuse bookings (`doctor_inactive`) |
| US-1.3 Doctor schedule | ✅ | Weekly editor with multiple sessions and 10/15/20-min slots; overlap rejected (test); slots are computed from the schedule, so changes never touch booked patients |
| US-1.4 Staff + roles | ✅ | Name + PIN sign-in; 5 wrong PINs → 5-min lock (verified); role checks on every route (desk → `/api/consult` and `/api/audit` = 403, verified) |
| US-2.1 Day slots | ✅ | Calendar day view, screenshot at 1440 and 375 px |
| US-2.2 Block a range | ✅ | Block drawer with live preview of affected patients; doctors limited to own schedule |
| US-2.3 Auto-reschedule | ✅ | Test: order kept, next working day + `needs_confirmation`, notices, call list only for non-app users, urgent never moved, atomic rollback, 14-day horizon. UI: S3 (3 moved to 7:00/7:15/7:30, 1 call needed) |
| US-2.4 Patient picks another time | 🟢 | Patient app sheet: same doctor, today + next 3 working days; slot conflicts return `slot_taken` |
| US-2.5 Doctor status | ✅ | Status select on the calendar; wait times include the delay (test); ≥15-min change notifies waiting patients; "Done for today" offers to move waiting patients |
| US-2.6 Calendar | ✅ | Day (column per doctor) and week views, date strip, picker, doctor filter, "via kiosk" marker, now-line, session breaks, cancelled list |
| US-2.7 Cancel | ✅ | Test: slot freed and patient notified; desk drawer requires a reason |
| US-3.1 Register by voice | 🟡 | Engine verified with live Gemini in Telugu, Hindi and English (typed turns); Sarvam STT/TTS verified separately (clean audio). **Live microphone not exercised**: the test browser blocks the mic |
| US-3.2 Register by typing | ✅ | Desk drawer (phone-first lookup, validation); `registerVisit` test |
| US-3.3 Returning patient | ✅ | Kiosk: "Welcome back, Lakshmi garu"; family picker for shared phones; meds and allergies skipped |
| US-3.4 Vitals | ✅ | "BP 150 by 90, sugar 210, weight 69" parsed (test + desk); out-of-range values flagged, not rejected |
| US-3.5 Medicine names | ✅ | LLM: "डोलो छह सौ पचास" → Dolo 650, "టెల్మా నలభై" → Telma 40; unclear → choice question or highlighted |
| US-3.6 Token + slip | ✅ | Token per doctor per day; A4 slip with QR (phone pre-filled) and printed PIN |
| US-3.7 Danger signs | ✅ | Rules in 4 languages (test), typed and voice; S2 → urgent, fixed 108 line, red staff alert with sound, top of the queue |
| US-3.8 Noise / unclear | ✅ | Two failed tries → typing (+ desk alert at the kiosk); mic failure → typing (seen in browser) |
| US-3.9 Kannada | 🟡 | All lines exist in kn-IN; script-based detection; **pending native review** (labelled in UI and README) |
| US-4.1 Queue board | ✅ | Per doctor, urgent pinned, next actions, flags (returning, uploads, kiosk) |
| US-4.2 Wait time | ✅ | Test: ahead × measured average (slot length until measured) + delay, rounded up to 5 |
| US-4.3 Turn near (S) | 🟢 | Fires once when ≤ 2 are ahead |
| US-5.1 My queue | ✅ | Doctor workspace queue + *Start consultation* |
| US-5.2 10-second glance | ✅ | Five lines with source tags, unsure highlights, "What they said" transcript |
| US-5.3 Since last visit | ✅ | BP/sugar/weight trend with neutral arrows, last Rx, follow-up on time/late/missed, self-reported adherence (hidden when there's no app data) |
| US-5.4 History + uploads | ✅ | Timeline, uploads marked *not verified* until opened |
| US-5.5 Dictate Rx | 🟡 | Typed dictation → LLM structured draft verified (~1 s); rules parser tested; **spoken dictation not exercised** (mic) |
| US-5.6 Same as last time | ✅ | UI: copied Lakshmi's 3 medicines; never auto-approved |
| US-5.7 Approve & share | ✅ | Test: approval gate (unclear item blocks), idempotent, v2 supersedes v1, draft never notifies. UI: approved → voice note ready |
| US-5.8 Doctor notes | 🟢 | Private by default; "Share with patient" shows on the visit |
| US-5.9 Ambient listening | ⏭ | Finale |
| US-6.1 Voice note | ✅ | Real Sarvam Telugu voice note (53 s) from fixed templates (test, 4 languages); desk *Play for patient*; browser speech fallback |
| US-6.2 Printable Rx | ✅ | A4 view with clinic header, registration number, items, approval line; print → PDF |
| US-7.1 Login | ✅ | Phone + PIN; kiosk one-time QR (reuse refused: verified); first-use PIN setup; 15-min patient lock; family picker |
| US-7.2 Today | ✅ | Token, slot, position + estimate, doctor status, moved notice with OK / Pick another time |
| US-7.3 Visits | ✅ | Approved content only (no private notes, no drafts), voice player, readable dose chips, print |
| US-7.4 Uploads | 🟡 | JPG/PNG/PDF ≤ 10 MB built (type and size checks); voice note ≤ 60 s needs a mic (not exercised) |
| US-7.5 Book follow-up (S) | 🟢 | Book sheet in the app |
| US-8.1 Medicine schedule | ✅ | Morning/afternoon/night groups; a doctor's newer prescription replaces that doctor's older course (no duplicates) |
| US-8.2 Taken + undo | ✅ | Test: undo within 10 min only; other patients can't mark |
| US-8.3 Running out | ✅ | Test: remaining, days left, alert ≤ 3 days, "I bought more" resets, no alert when the course ends first. UI: Amlodipine alert |
| US-8.4 Reminders | 🟢 | Ticker: max 3 medicine notices a day (deduplicated), follow-up the day before at 18:00 and on the day at 08:00 IST |
| US-9.1 In-app notices | ✅ | Localized notices (booked, moved, delay, cancelled, Rx, medicine, running out, follow-up, turn) |
| US-9.2 Phone push (S) | 🟡 | System notification while the app is open; background web push not included |
| US-9.3 Call list | ✅ | S3: Ayesha (never opened the app) listed; "Called ✓" |
| US-9.4 Staff alerts | ✅ | Red banner + sound for urgent, info rows for moves and kiosk help |
| US-10.1 Live day view | ✅ | Owner Today: counts, average wait and consult (marked "not measured" until there's data), per-doctor strips |
| US-10.2 Day summary | ✅ | New vs repeat, no-shows, follow-ups tomorrow, Rx approved, voice notes played, glance-before-consult %, adherence |
| US-10.3 Export | ✅ | CSV (Excel, BOM) + print/PDF; audited (verified) |
| US-11.1–11.6 Safety | ✅ | Consent (decline wipes the transcript), fixed advice line, audio never stored, source tags, audit log, fictional seed |
| US-12.1 No keys | ✅ | `docker compose --env-file /dev/null up`: app on :3000, typed kiosk flow, `{"error":"key not set"}` for audio |
| US-12.2 Seed data | ✅ | 3 doctors on different days, 4 staff, 15 patients, histories, today's queue |
| US-12.3 Reset | ✅ | Owner: type RESET to confirm |
| US-12.4 Mobile | ✅ | Staff calendar and patient app at 375 px, kiosk at 768×1024 portrait and 1440 desktop: no horizontal scroll, no hidden actions |
| US-12.5 Fast | 🟡 | Measured per step: STT ~0.5 s, LLM ~0.7–1.1 s, TTS ~1.8 s, so roughly 3–3.5 s end of speech → reply audio. End-to-end p50 with a live mic not measured |
| US-12.6 Tests | ✅ | 15 tests: slots, blocks, wait, running out, templates, red flags, roles, approval/versioning, registration |
| US-13.1 Kiosk mode | ✅ | Unlock with any staff PIN; leaving needs a PIN |
| US-13.2 Welcome | ✅ | 4-language invitation, one *Tap and speak* orb, language chips, type/help |
| US-13.3 Conversation | ✅ | One question at a time, progress steps, typed number skips confirmation (spoken numbers are confirmed), read-back in the patient's own words |
| US-13.4 Auto booking | ✅ | Token 11 booked, appears on the desk "via kiosk" |
| US-13.5 QR handoff | ✅ | Personal QR, 3 illustrated steps, 10-min expiry, single use, "Phone connected" via polling |
| US-13.6 Privacy reset | 🟢 | Resets on QR use, 60 s idle (12 s warning) or Done; session deleted on the server |
| US-13.7 Kiosk danger signs | ✅ | Emergency screen, fixed line, staff alert (S2) |
| US-13.8 Help | ✅ | "Need help?" alerts the desk; two failed tries also alert |

**Blocked M stories:** none. The remaining gaps are verification gaps (a live microphone over https, real noisy voices), not missing features.

## Decision log
1. **Node 24 instead of Node 20:** Node 20 reached end of life in April 2026; Node 24 has built-in SQLite, so there are no native packages in Docker.
2. **No front-end framework or build step:** vanilla ES modules with an escaping `html` template tag, which is faster to ship and easy to audit.
3. **Slots are computed, not stored:** schedule edits can never strand booked patients; bookings outside a new schedule stay visible as "Outside the schedule".
4. **One PIN per phone number (family):** matches how Indian families share phones; the family picker separates records.
5. **Kiosk QR = one-time token in the URL fragment:** not sent to servers or logs; the slip QR carries only the phone, and the PIN is printed.
6. **Typed keypad numbers skip confirmation; spoken numbers are confirmed:** fewer steps, without losing the safety of the read-back.
7. **A doctor's newest prescription replaces that doctor's older course:** prevents duplicate medicines after a refill; other doctors' courses continue.
8. **Adherence is hidden when there's no app data:** "no data" is not the same as 0%.
9. **The read-back repeats the patient's own words:** the LLM may restate them in the same language and script; the stored complaint is in English for the doctor.
10. **Danger signs:** rules first; the LLM can only add a flag; urgent appointments are booked "now", outside the slot grid, and never auto-moved.

## Self-critique (0–5)
| Area | Score | Why |
|---|---|---|
| Requirement fidelity | 4 | All M stories built; gaps are live-mic and tablet verification |
| Task efficiency | 4 | Returning patient: about 5 taps/turns at the kiosk; prescription refill: 2 taps + approve |
| Visual polish | 4 | One coherent system across 4 surfaces; checked at 375, 768 and 1440 |
| Kiosk + localization | 4 | Fully localized; Kannada pending native review |
| Elder accessibility | 4 | Big type, voice + tap + type for every step, voice note + readable text |
| Safety, privacy, roles | 4 | Server-side roles, approval gate, rules-first danger signs, audit; not a production security audit |
| Edge-case states | 4 | Mic denied, no keys, offline, expired QR, lockouts, conflicts, no-room blocks |
| Cross-device | 4 | 375, 768 and 1440 checked; landscape tablet relies on responsive rules |
| Functional integrity | 5 | Real persistence, real providers, no mocked successes |
| Demo readiness | 4 | S1–S5 pass; needs a rehearsal with a real mic over https |
