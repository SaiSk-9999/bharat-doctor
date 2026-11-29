# Part 0: full-circle test report

Date: 29 November 2026 (a Sunday). Code: commit `c1bed46` plus the uncommitted Part 0 work (steps 1–5 and the fixes below).
Data: fictional only. No provider keys (`LLM_API_KEY` and `SARVAM_API_KEY` empty). Nothing was run against the live Render site.

## How it was tested

1. **Automated, end to end:** `test/full-circle.test.js` runs the real staff and patient routes over HTTP with three separate signed-in devices: the patient's phone, the desk and the doctor. It uses an in-memory database and a controlled clock. Day 1 is the next Monday at 10:00 IST, and the return visit is the next day.
2. **Browser walk-through:** a throwaway server (a fresh seeded database in a temporary folder, port 3095) with a phone-sized patient tab (375×812) and a desktop staff tab. The temporary database was deleted afterwards. The local demo database `data/bharat.db` was not touched.
3. **Full suite:** `npm test`.

## Results

Evidence: **A** = automated test, **B** = done in the browser, **A+B** = both.

| # | Step | Result | Evidence | Notes |
|---|------|--------|----------|-------|
| 1 | Patient scans the clinic QR → app opens | Pass | A+B | `/c/<key>` goes to the sign-in screen. After "Make a new clinic QR", the old key is refused. Scanning a printed poster with a real phone: **not run**. |
| 2 | Signs up with OTP = last 4 digits of the mobile | Pass | A+B | Code screen → profile → "Your PIN 3210" (the last 4 digits). The code is a **demo code (simulated)**: no SMS or WhatsApp is sent. |
| 3 | Describes the problem by voice | **Simulated** | A+B | Typed into Sahayak: "not feeling well, fever and cough…" → "Noted for your doctor". It appears on the desk under "Needs a person" and on the doctor's glance. **Spoken input is blocked** without the speech key (Sarvam). |
| 4 | Token + visit QR | Pass | A+B | Booked from the calendar with a reason → token 11 → "Show my QR". Only future times today were offered. |
| 5 | Desk checks in by token / QR | Pass (token); QR route pass | A+B / A | Typing token 11 → Find → Check in worked in the browser. Checking in with the QR code works, and a reused code is refused (automated). **Camera scanning: not run** (the browser pane has no camera). The patient's phone updated live to "4 ahead of you, about 35 min". |
| 6 | Doctor sees the summary | Pass | A+B | The queue shows the reason. The glance shows the problem and the patient's own message. The desk is refused access to clinical details (403). |
| 7 | Doctor records with consent | **Simulated** (typed transcript) | A | Recording without consent is refused. With consent, a typed transcript → stop → draft made by the built-in rules. In the browser the recorder says "Voice key not set: write notes by hand". **Live recording and AI notes are blocked** without the speech and AI keys. |
| 8 | Doctor approves the prescription | Pass | A+B | Typed dictation "Paracetamol 500 1-0-1 for 5 days after food" → correct draft (quantity 10) → "Approve & share" → visit marked Done. Voice dictation needs the speech key. |
| 9 | Patient hears the talking prescription | Pass (text) / **audio blocked** | A+B | The Visits tab shows the spoken text, the medicine chips and Print. Without the Sarvam key, the server marks the audio `unavailable` and the app reads it with the phone's own browser speech. Whether that sounds right on a real phone: **not run**. |
| 10 | Books the next visit by Sahayak or calendar | Pass | A+B | "Book me with Dr. Rao tomorrow morning" → 2 real free morning times. Confirm stays disabled until a time is tapped. Nothing is booked before the tap (automated). Booked as token 13; the audit log records "Sahayak voice". The calendar path was verified in step 4. |
| 11 | Desk and doctor calendars show it | Pass | A+B | Dr. Rao's calendar and the desk calendar show it; Dr. Fatima's does not. Live update when a patient cancels was browser-verified in step 5. |
| 12 | Patient returns, checks in, doctor sees the history | Pass | A only | Controlled clock moved to the next day → the token finds the visit → check in → the doctor's view shows the earlier visit (complaint and Paracetamol), the last prescription and the follow-up as on time. Not done live in the browser, because that needs the system clock moved. |

## Defects found and fixed during this test

- **Visit QR card after check-in:** an open QR card still said "Show this at the front desk" after the desk had checked the patient in. It now says "You are checked in."
- **Wrong source label:** the doctor's glance labelled a complaint typed in the patient app as "Desk". It now says "Patient app", and the "In their words" box says "as written in the patient app".

## Blocked for real use (and why)

| Capability | Status | Needs |
|---|---|---|
| Spoken input (Sahayak, kiosk, doctor dictation, consult recording) | Blocked | Sarvam speech key, plus testing on a real device |
| AI consult notes | Simulated with the built-in rules only | AI key, plus clinician review of output quality |
| Prescription audio (server TTS) | Blocked; the browser-speech fallback works | Sarvam speech key; playback check on real Android/iPhone |
| OTP by SMS / WhatsApp | Blocked; demo code only | SMS or WhatsApp provider set up (the adapter refuses demo codes once a clinic is marked as holding real data) |
| Camera scan of the visit QR | Not run | A real phone or desk webcam |
| Telugu / Hindi / Kannada wording | Unverified | Review by native speakers (Kannada especially) |
| Real patient data | Not allowed | The demo sign-in rule (code and PIN = last 4 digits) is unsafe for real patients by design. Real OTP, a privacy review and the "real data" switch are required first. |

## Test counts (this run)

- `npm test`: 107 tests; **103 pass, 4 fail**. The 4 failures are the known Sunday-only failures (KI-02): POST-008, POST-026, POST-027 and "ambiguous tokens". They have been failing on Sundays since before Part 0.
- With the clock shifted to Monday: **107 / 107 pass**, in 7 of 8 runs. One run had a single file-level failure in the existing `test/voice.test.js` that did not repeat. Cause: **unverified** (possibly timing).
- New in Part 0: leads (10), staff setup (7), patient sign-up (8), visit QR (6), booking (6), full circle (9).
