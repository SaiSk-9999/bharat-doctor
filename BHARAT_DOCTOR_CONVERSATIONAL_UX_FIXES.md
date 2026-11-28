# Bharat Doctor 2.0: Conversational UX fixes (post-UAT)

**Date:** 28 Nov 2026 · **Build:** local, isolated fictional database · **Scope:** the three gaps the product owner found by hand, plus a safety recheck of urgent escalation.

> **Evidence labels used here**
> - **Live**: real Sarvam speech services and real Gemini, called over HTTP against the running server with fictional patients.
> - **Browser**: clicked through in the in-app browser (one desktop engine, 1366 px and 820 px wide).
> - **Automated**: unit or runner tests. Speech is simulated with typed transcripts, so these prove the workflow, not recognition quality.
> - **Not run**: no evidence yet.
>
> No real microphone, real phone, real human voice or usability session was used. Nothing in this document claims otherwise.

## Summary

| Gap | Before | Now | Evidence |
|---|---|---|---|
| 1. Patients had to tap Yes during a voice conversation | Kiosk stopped listening at 4 steps (number check, who is the patient, doctor, final read-back). Staff voice needed a Confirm tap. | The microphone reopens after every question in a voice session. Spoken yes, no, corrections and choices move the conversation on. Buttons stay as an alternative. | Automated (POST-001–008). Live mic: **not run** |
| 2. Prescription audio failed to play | Seeded prescriptions had no voice text, so playback failed with "no voice". New audio wasn't tied to its version, had no retry, and was served without byte-range support (iPhone Safari needs it). | Version- and language-bound audio is made from the approved items only, with polling, retry and byte-range serving. The player is built for elderly users. | **Live** in te/kn/hi/en; **Browser** playback (Telugu, progress 0:01 → 0:10 of 0:33) |
| 3. Consultation Save didn't produce a draft | No consultation recorder existed: "Dictate" stops at a pause and only reads medicines, and "Save note" saved hand-typed text. | Consented recording runs Record → Stop → Save & generate → Review. Every field is tagged with who said it and the words it came from, and saves as one private note. Medicines go to the private draft, flagged. | **Live** (Gemini) + Automated (POST-021–027) + Browser (consent gate) |
| Safety: urgent escalation | Staff voice raised an alert but marking urgent needed a tap. A patient-app danger sign only alerted staff. | Staff voice marks an identified patient urgent at once, with Undo. The patient app now also flags that patient's open visit today. | Automated (POST-009/010/033/034) + **Live** (URGENT-FROM-HOME) |

## Gap 1: Voice conversation needed taps

**Reproduction (code baseline, commit `33b1844`):** `public/js/kiosk.js` `afterReply()` set `handsFree = … && !['phone_confirm','person','doctor','choice'].includes(step)`, and the mic orb was hidden on those steps. After "I heard 98765 43210, is that right?" nothing was listening, so the patient had to tap. The prompt itself said "check it on the screen". Staff voice previews had only a Confirm button. There was no way to answer them by voice.

**Root cause:** the hands-free loop deliberately excluded confirmation steps, and the server had no scoped way to treat a spoken reply as an answer to a *pending* question.

**Changes**
- **Kiosk** (`public/js/kiosk.js`, `src/routes/intake.js`, `src/intake.js`, `src/lang.js`):
  - Listening resumes after every question in an explicitly started voice session, with a 250 ms gap so the device's own voice isn't recorded.
  - A visible "Pause listening" control was added. Voice ends on cancel, Done, typing mode or reset.
  - The number read-back now says the last four digits and accepts "yes" or a corrected number.
  - "No, the last four are 4321" updates only those digits, without restarting.
  - Each turn carries a sequence number. A repeated event or network retry returns the same answer, and a second turn while one is in progress gets `409 busy`.
- **Shared intent** (`src/understand.js`):
  - `confirmIntent()` recognises yes / no / unsure in English, Telugu, Hindi and Kannada.
  - Uncertainty ("not sure", "पता नहीं", "తెలియదు", "ಗೊತ್ತಿಲ್ಲ") is never a yes. Short replies are decided by rules before any AI call.
- **Staff voice** (`src/actions.js` `reply()`, `POST /api/voice/command/:id/reply`, `public/js/command.js`):
  - After a preview or a question, the panel listens once for "yes", "no", "the second one", a name or a token.
  - A reply answers only *this* user's *pending* request. A stray or expired "yes", or one belonging to another user, does nothing.
  - Confirmation is idempotent, and a danger sign in the reply always takes over.
- **Risk tiers kept:**
  - Read-only answers come at once.
  - Changes still show a preview and need an unambiguous yes or a tap.
  - **Approving a prescription is never a voice action**, and confirming a phone number doesn't sign anyone in.

**Before → after (code-counted, not timed with people)**

| Flow | Mandatory taps before | Mandatory taps now |
|---|---|---|
| New patient at the kiosk, after "Tap and speak" (number check, doctor, read-back) | 3 | 0 (taps optional) |
| Returning patient on a shared phone (+ "who is the patient") | 4 | 0 |
| Staff voice change ("Token 14 has arrived") | 1 Confirm tap | 0 (spoken "yes"), or 1 tap |
| Staff voice danger sign about an identified patient | 1 "Mark urgent" tap | 0 (marked at once; Undo available) |

**Still to prove:** real-microphone turn-taking, echo from a real speaker, background speech, and p50 round-trip time. These need https and real devices, so they are **not run** (see `uat/pilot-validation-checklist.md`).

## Gap 2: Talking prescription failed to play

**Reproduction:** in the committed build:
- Seeded approved prescriptions were stored with `voice_status = 'browser'` and **no `voice_text`**.
- The player therefore called browser speech with empty text, which failed ("no voice"), even with a Sarvam key set.
- New approvals generated audio once. While it was being made the player fell back to browser speech, which has no Telugu or Kannada voice on most devices, and nothing refreshed when it finished.

**Root causes, all on the server side; the UI only showed the symptom**
1. Old and seeded prescriptions never got voice text, so audio could never be made for them.
2. There was no "being prepared" state the app could poll, and no retry after a provider failure.
3. The audio was served as a plain stream with no `Content-Length` and no byte-range support, which iPhone Safari refuses.
4. One file name per prescription id (`rx-<id>.wav`) with a 24-hour cache meant a new version or a language change could replay old audio.

**Changes** (`src/rx.js`, `src/routes/patient.js`, `src/routes/print.js`, `src/routes/staff.js`, `src/seed.js`, `public/js/patient.js`, `public/css/app.css`)
- **Text:** `ensureVoiceText()` builds the text from the approved items only, using the fixed, reviewed dose templates in the patient's current language. Drafts are never voiced. A language change drops the old audio.
- **Generation:** `prepareVoice()` makes one audio job per prescription at a time, never duplicated, with one retry per part. A file is written atomically (`.tmp` then rename) and attached only if the version and language still match.
- **File names** include version and language: `rx-<id>-v<version>-<lang>.wav`.
- **Endpoints:**
  - `GET /api/patient/rx/:id/voice` reports the state.
  - `POST …/voice/retry` retries generation.
  - `GET …/audio?k=<version>-<lang>` serves byte ranges with `no-cache`.
  - Only the owning family can reach these; another family gets 404 and no session gets 401.
- **Player:** Listen, play/pause, progress, replay, speed, loading and "preparing" states, a clear error with Retry, and the caption in the patient's language.
  - It says "ready" only when the audio actually loads.
  - If the provider fails, browser speech is offered and labelled as the device voice.
  - The written prescription and the PDF are always available.

**Evidence**
- **Live:** approving gives a Kannada voice note **ready in 4.5 s**. A byte-range request returns `206 audio/wav`, and approving twice leaves one approved prescription.
- **Live:** Hindi (14.0 s of audio) and English (12.9 s) were generated and downloaded.
- **Browser:** a Telugu seeded prescription that used to fail now plays. The network log shows `voice → 200` and `audio → 206`, and progress moved 0:01 → 0:10 of 0:33.
- **Automated:** POST-011 to 014 cover seeded rows getting text, language change dropping audio, drafts never voiced, and "ready" requiring a real file.

**Not run:** sound on a real Android phone or iPhone, playback after a provider 429 or timeout on a real network, and native-speaker review of the Telugu, Hindi and Kannada lines (Kannada is still marked pending review).

## Gap 3: Consultation Save didn't produce a draft

**Reproduction:** in the committed build there was **no consultation recorder**.
- "Dictate" records until the doctor pauses and parses only medicines.
- "Save note" stores what was typed.
- Recording a conversation and pressing Save therefore could not produce a structured note. This was a missing feature, not a broken stage.

The original PRD deliberately deferred full consultation listening. The owner has since asked for it, with consent, so it is built as a deliberate, visible, consented session and never as ambient recording.

**Changes** (`src/consult.js`, new `consult_sessions` table in `src/db.js`, routes in `src/routes/staff.js`, `public/js/consult.js`, `public/js/voice.js`, `public/css/staff.css`)
- **Consent first:** the doctor says a fixed consent line and ticks "<patient> agreed to the recording". Without that the server returns `400 consent_required`. "They said no: I'll write notes" leaves manual notes available.
- **Who can record:** only this patient's own doctor (`403` for the desk and for other doctors). Nothing starts when a patient is opened.
- **During recording:** a visible recording state and timer, pause/resume/stop, "Record more" after stopping, and an automatic stop at 20 minutes. A page reload never resumes recording by itself.
- **Audio handling:** audio goes up in short pieces, is transcribed in memory and is **never written to disk**. Pieces are idempotent by sequence number, so a retried upload is not duplicated.
- **Save & generate** shows progress: Recording completed → Picking out what was said → Draft ready for your review.
  - Generation is idempotent, and parallel clicks share one job.
  - If it fails, the transcript is kept and Retry or manual entry is offered.
- **Extraction** fills 12 fields: complaint, duration, symptoms, history, current medicines, allergies, readings said aloud, observations, assessment, instructions, tests, follow-up.
  - Each field has a value, a source (patient / doctor / uncertain / not stated) and the words it came from.
  - The server drops any field whose quoted words aren't actually in the transcript.
  - An assessment not said by the doctor is marked uncertain.
  - Missing information stays "Not stated".
  - If the AI is unavailable, a rules-only draft fills readings and dictated medicines and nothing else.
- **Review:** every field can be edited. Saving creates **one private note**: saving again updates it, and it is never shown to the patient.
- **Medicines** go into the private prescription draft **flagged unclear**. They never overwrite what the doctor already entered, and approval stays the doctor's own tap.

**Evidence (live Gemini, typed transcript of a role-played fictional consultation)**
- **Filled with the right source:** complaint, duration, symptoms and current medicines as patient-said; readings, tests and follow-up as doctor-said.
- **Left blank, as they should be:** history, allergies, observations, assessment (the doctor never stated a diagnosis), instructions.
- **Dictated medicine:** Telma 40, 1-0-0, 30 days. It went to the draft flagged unclear, with the source sentence attached.
- **Saving twice** left 1 note, private, and not visible in the patient app.
- **Access:** the desk reading the consultation gets 403, and the desk or another doctor starting a recording gets 403.
- **A defect this run found and fixed:** the AI sometimes put the strength inside the drug name, giving "Telma 40 40". `normaliseItem()` now removes the repeated strength (POST-035).

**Not run:** a real two-person recording through a microphone, mixed-language speech, noisy rooms, and whether speaker attribution is reliable. Speakers are inferred from words, not voices, and the screen says so.

## Safety recheck: urgent escalation (BD-130 and the patient app)

- **Kiosk:** a danger sign ends the intake at once with the fixed emergency line and a critical staff alert. If the person is identified, an urgent visit is created. No confirmation step (unchanged; verified in code).
- **Staff voice:** the danger sign is checked by rules **before** any AI call.
  - Every staff screen is alerted at once.
  - A clearly identified patient is marked urgent and moved to the top of the queue straight away, with **no confirmation gate**. An audited Undo exists for false alarms.
  - If the patient can't be identified, the alert still goes out and staff are asked "which patient?".
- **Patient app** (new in this pass):
  - A danger sign in Ask or a voice note still gives the fixed 108 line and a staff alert.
  - It now also **flags today's open visit as urgent** and names the token in the alert.
  - It deliberately doesn't mark the patient as arrived, because they may be at home. No visit is invented when none exists.

## Other fixes in this pass
- The doctor's workspace was squeezed into three columns at 1024–1280 px (an unconditional CSS rule overrode the breakpoints). It now goes to two, then one column (`public/css/staff.css`).
- UAT runner BD-014 used to report "Blocked" after 18:45 IST. It now proves the same rule on the next working day, with expected slots taken from `/api/slots` rather than hard-coded.

## Files changed
- **Backend:** `src/actions.js`, `src/ask.js`, `src/consult.js` (new), `src/db.js`, `src/intake.js`, `src/lang.js`, `src/routes/intake.js`, `src/routes/patient.js`, `src/routes/print.js`, `src/routes/staff.js`, `src/rx.js`, `src/schedule.js`, `src/seed.js`, `src/understand.js`
- **Frontend:** `public/js/command.js`, `public/js/consult.js`, `public/js/kiosk.js`, `public/js/patient.js`, `public/js/patient-i18n.js`, `public/js/voice.js`, `public/css/app.css`, `public/css/kiosk.css`, `public/css/staff.css`
- **Tests and evidence:** `test/post-uat.test.js`, `uat/run.mjs`, `uat/live-e2e.mjs`, `uat/results-post.json`, `uat/results-live-e2e.json`, `uat/make_post_results.py`, `uat/Bharat_Doctor_2.0_Post_UAT_Results.xlsx` / `.csv`

## Test results (28 Nov 2026)
- `npm test`: **56 / 56 pass**, offline with no keys (24 of them are the POST-xxx tests).
- `node uat/run.mjs post`: **146 Pass, 3 Pass with friction, 0 Fail, 9 Blocked, 10 Not run, 1 N/A** (169 including runner-only BD-109b).
- `node uat/live-e2e.mjs`: **19 / 19 pass** with live providers on fictional data.

## Remaining blockers
See `uat/BHARAT_DOCTOR_POST_UAT_GAP_REPORT.md` §5 and `uat/pilot-validation-checklist.md`. In short:
- live microphone over https
- real phones
- real native-speaker voices
- native-language review of the fixed lines
- the caregiver access decision
- human usability sessions
