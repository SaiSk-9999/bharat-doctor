# Bharat Doctor 2.0: A clinic you can operate by speaking

**Listen. Remember. Act. Speak.** This document covers the voice-to-action layer added on top of the Round 2 build:
- what friction it removes;
- every supported intent and who may use it;
- how it stays safe;
- what was tested.

## 1. Friction assessment (before → after)
| Who | Before (1.0) | After (2.0) |
|---|---|---|
| **Front desk** | Calendar, queue, registration and vitals were separate screens; "doctor is late" took 3 clicks plus a menu; there was no difference between *booked* and *arrived* | **OPD Command Center** is the home screen: Expected → Needs vitals → Ready → With doctor → Done, each card with its one next action. **"Dr. Rao will be 30 minutes late"** shows a preview of every waiting patient's new estimate, then applies on one tap. **"Token 14 has arrived"** checks the patient in |
| **Nurse / assistant** | Open the appointment drawer, find the patient, type 4 fields | **Vitals Mode**: the next patient is already selected. Say or type **"Token 7, BP 150 by 90, sugar 210, weight 68"**; the values fill the boxes, highlighted, with units, and **Save & next** saves them (and checks the patient in if needed) |
| **Doctor** | Scroll the history to compare readings and find the last prescription | **"What changed since her last visit?"** returns recorded comparisons with dates and sources: vitals, last approved prescription, self-reported adherence, uploads and patient-reported updates. One-tap chips on every patient. **"Create a draft from her last prescription"** and **"Add Telma 40, 1-0-0, 30 days"** go straight into the *draft*; approval is still a deliberate tap |
| **Patient / family** | Navigate 4 tabs to find answers | **Ask** button: "When is my appointment?", "What do I take tonight?", "Read my prescription", "When should I come back?", answered from their own approved records, in their language, spoken back. Between visits: **"I missed yesterday's dose"**, "I ran out", "I'm not feeling well" are recorded for the doctor (danger signs escalate) |
| **Returning patient at the kiosk** | Medicines were silently assumed unchanged; had to pick a doctor from a list | **"Are you still taking Metformin 500, Glimepiride 1, Amlodipine 5, with no new allergies?"** (yes keeps them; no asks again), then **"Would you like to see Dr. Rao again?"** |
| **Owner** | Counts only | **"How many did we see today?"**, "doctor-wise appointments", "appointments affected by the emergency", plus an **Effort saved** card from *measured* events: kiosk time, voice requests, vitals by voice, prescription prep time, talking prescriptions played |
| **No-smartphone patient** | (already supported) | Unchanged and equal: desk registration or kiosk, a printed slip, the desk plays the talking prescription, and a printed A4 prescription. Nothing requires an app, a QR code or notifications |

## 2. Architecture
```
Speech (deliberate tap, no ambient recording) → Sarvam STT
  → danger-sign rules (deterministic, before AI)
  → intent: deterministic rules first; AI (Gemini, allowlisted intents for THIS role) only fills what rules can't
  → entities resolved from the database (doctor, patient, token, appointment); never ids from the model
  → permission check on the server (role allowlist + "own patients / own schedule" for doctors)
  → missing or ambiguous? → clarify (choice chips or a typed answer); never guess
  → read-only → answer from real records    |   change → PREVIEW (what will happen) → Confirm (single use, idempotent)
  → execution through the SAME functions the buttons use (checkIn, setDoctorStatus, blockRange, addVitals, sameAsLast, dictate)
  → audit log + measured event → live updates to every screen (SSE)
```
- Files: `src/actions.js` (staff engine), `src/ask.js` (patient), `public/js/command.js` (the shared "Speak to Bharat Doctor" panel), `public/js/opd.js`, `public/js/vitals.js`.
- **The model can't change anything by itself.** It may only name an intent from the role's allowlist and propose raw values. Days for schedule changes come **only** from words actually spoken: an AI-assumed "today" was found in testing and removed.
- Pending actions expire after 5 minutes and are tied to the staff member who made them. A second confirmation returns the first result; it never runs twice.

## 3. Intent registry and role permissions
| Intent | Example | Type | Owner | Desk | Doctor |
|---|---|---|---|---|---|
| count.waiting | "How many patients are waiting?" | read | ✅ | ✅ | ✅ (own queue) |
| count.seen | "How many patients did we see today?" | read | ✅ | ✅ | ✅ |
| queue.show | "Show Dr. Fatima's waiting patients" | read | ✅ | ✅ | ✅ (own) |
| doctorwise | "Show today's doctor-wise appointments" | read | ✅ | ✅ | ✗ |
| appointments.affected | "Show appointments affected by the emergency" | read | ✅ | ✅ | ✗ |
| report.opd | "Show today's OPD report" | read | ✅ | ✅ | ✗ |
| appointment.find | "Find Lakshmi's appointment" | read | ✅ | ✅ | ✅ (own patients) |
| register.open | "Register Lakshmi for Dr. Rao" | opens form | ✅ | ✅ | ✗ |
| appointment.checkin | "Token 14 has arrived" | **change → confirm** | ✅ | ✅ | ✗ |
| doctor.status | "Dr. Rao will be 30 minutes late" | **change → confirm** | ✅ | ✅ | ✅ (self only) |
| schedule.block | "Block Dr. Rao from 6 to 7 PM today" | **change → confirm** | ✅ | ✅ | ✅ (self only) |
| vitals.record | "Token 7, BP 150 by 90, sugar 210" | **change → confirm** | ✅ | ✅ | ✗ |
| patient.open | "Open Lakshmi" | navigate | ✅* | ✗ | ✅ |
| memory.changes / lastRx / vitals / report / adherence | "What changed since her last visit?" | read (clinical) | ✅* | ✗ | ✅ (own patients) |
| rx.sameAsLast / rx.dictate | "Create a draft from her last prescription" | **draft only** | ✅* | ✗ | ✅ (own visit) |

\* The owner needs a linked doctor profile for clinical intents.

**Approve & share is not a voice intent.** Prescriptions are approved only by the doctor's deliberate tap after reviewing the full draft.

**Patient Ask** (signed-in patient, selected family member only): appointment, wait, read prescription, medicines for a time of day, follow-up date, reports, book a visit. Updates recorded for the doctor: missed dose, ran out, unwell, new report. **No advice, no dose instructions, no refills**; danger signs → the fixed 108 line plus a staff alert.

## 4. The 15 acceptance scenarios
| # | Scenario | Result | Evidence |
|---|---|---|---|
| 1 | Multilingual returning registration (Telugu) | ✅ | Kiosk: "Welcome back, Lakshmi garu" → complaint in Telugu → "still taking Metformin…?" → "see Dr. Rao again?" → read-back in her words → token (API run; UI earlier) |
| 2 | "Dr. Rao will be 30 minutes late" | ✅ | Preview of each wait (e.g. ~10 → ~40 min), confirm, status saved, notices sent; second confirm idempotent (test + browser) |
| 3 | Nurse vitals for a token | ✅ | Voice/typed line → patient switched to token 7 → values with units highlighted → Save → doctor view (test + browser) |
| 4 | "What changed since Lakshmi's last visit?" | ✅ | Recorded vitals with dates, last approved Rx, adherence ("No app data" when none), uploads, patient updates; Dr. Fatima refused (test) |
| 5 | Prescription dictation | ✅ | Dictation → structured draft with unsure highlights → approve (1.0 flow) + voice "add …" → draft only |
| 6 | Talking prescription | ✅ | "Read my prescription" → opens and plays the latest approved voice note; browser speech + text fallback |
| 7 | Follow-up continuity | ✅ | Returning visit shows the previous approved Rx, the vitals trend and patient-reported updates since the last visit; no repeated questions at the kiosk |
| 8 | No-smartphone patient | ✅ | Desk registration → printed slip → desk "Play for patient" → printed A4 prescription; no step needs a phone |
| 9 | Emergency intake | ✅ | Rules in 4 languages; kiosk, desk-typed and patient-app reports alert staff (tests) |
| 10 | Emergency schedule blocking | ✅ | Voice block: missing day → clarify → preview with affected patients (urgent marked "won't be moved") → confirm → ordered moves (tests) |
| 11 | Ambiguity | ✅ | Shared token number → "Which patient?" chips; "20 minutes late" → 15/30/60; no day → Today/Tomorrow chips (tests) |
| 12 | Unauthorized command | ✅ | Desk asking clinical memory, and Dr. Fatima blocking or changing Dr. Rao's status → refused, nothing changed, audited (tests) |
| 13 | AI unavailable | ✅ | Whole test suite runs with **no AI keys**: rules parse every example command; typed registration, queues, records and manual prescriptions work |
| 14 | Shared family records | ✅ | One phone + PIN → explicit "Whose details?" picker; Ask/meds/updates always scoped to the selected patient on the server (`requireSelectedPatient`). Prototype note: the family shares one PIN, which is not individual caregiver authorization |
| 15 | Cross-device | 🟡 | 375 px (staff, patient app), 768 px portrait (kiosk), 1440 (staff) checked; landscape tablet relies on responsive rules; live microphone not testable in the test browser |

Automated tests: **24 passing** (`npm test`, run with AI keys removed).

## 5. Observed performance (this machine, live providers)
| Step | Measured |
|---|---|
| Rules intent parse | < 5 ms |
| Gemini intent + entity extraction (when rules can't) | ~0.8–1.1 s |
| Sarvam speech-to-text (short command) | ~0.4–0.6 s |
| Sarvam text-to-speech (one sentence) | ~1.7–2 s |
| Preview → confirm → live update on other screens | < 1 s |

## 6. Remaining limitations and production dependencies
- **Live microphone use** needs https and a real-device rehearsal. Voice accuracy with real, noisy, elderly voices is **not yet measured**.
- **Caregiver authorization** is a shared family PIN (prototype). Production needs per-person caregiver consent and separate credentials (SMS OTP after DLT registration).
- **Native-language review:** Kannada is pending; Telugu and Hindi need a final pass, including the talking-prescription dose templates (clinical review).
- **Staff voice commands are optimized for English with Indian names.** Hindi/Telugu/Kannada commands rely on the AI step (works when the key is set; otherwise use English or the screen).
- **The "Effort saved" numbers are measured from this system's events.** They are not clinic-validated time savings; a pilot is needed to claim ROI.
- **Not a production security audit** (DPDP Act review, penetration testing, hosting controls still needed).
