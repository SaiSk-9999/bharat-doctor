# Bharat Doctor · A clinic you can operate by speaking

**Patients speak. Clinics remember. Prescriptions speak back.** Listen · Remember · Act · Speak.

| | |
|---|---|
| **Live prototype** | https://bharat-doctor.onrender.com (free host: the first load can take up to a minute to wake). Sahayak (kiosk) PIN `4444` · Doctor `1111` · Desk `4444` · Patient `9848012345` / `2345` |
| **Demo video** | [youtu.be/ptpuvGFVUK0](https://youtu.be/ptpuvGFVUK0) (90 s) · script: [docs/VIDEO_SCRIPT.md](docs/VIDEO_SCRIPT.md) |
| **Pitch deck** | [docs/Bharat_Doctor_Pitch_Deck.pdf](docs/Bharat_Doctor_Pitch_Deck.pdf) |
| **Run locally** | `docker compose up --build` → http://localhost:3000. No keys or `.env` needed |

> **New in 2.0:**
> - **Speak to Bharat Doctor:** a voice-to-action layer for every staff role ("Dr. Rao will be 30 minutes late", "Token 14 has arrived", "What changed since her last visit?"). Every change is previewed and needs confirmation.
> - **OPD Command Center** and **Vitals Mode** for the desk.
> - **Patient memory** for doctors.
> - **Ask** for patients, plus updates between visits.
> - **Sahayak continuity:** "still taking these medicines?" and "see Dr. Rao again?"
> - **Measured effort saved** for the owner.
> - **Truly conversational voice:** in a voice session the mic reopens after every question; a spoken "yes", "no" or correction answers it (taps stay optional).
> - **Talking prescription, reliable:** version-bound audio in the patient's language, with retry, byte-range playback for iPhone, and an elder-friendly player.
> - **Consented consultation → draft:** the doctor records with the patient's consent, then *Save & generate* gives a source-tagged, editable draft and one private note. Audio is never stored.
>
> See [docs/VOICE-TO-ACTION.md](docs/VOICE-TO-ACTION.md), [BHARAT_DOCTOR_CONVERSATIONAL_UX_FIXES.md](BHARAT_DOCTOR_CONVERSATIONAL_UX_FIXES.md) and [uat/BHARAT_DOCTOR_POST_UAT_GAP_REPORT.md](uat/BHARAT_DOCTOR_POST_UAT_GAP_REPORT.md).

**A voice-first OPD system for small Indian clinics.** Patients tell their story once, to **Sahayak**, the voice check-in in the waiting room, in Telugu, Hindi, Kannada or English. The front desk stops typing. The doctor sees what changed in 10 seconds and approves a prescription in 30. Elders hear that prescription at home, in their own language.

> Built for the **Scaler × Wispr Flow "India Runs on Voice"** hackathon · Theme: **Healthcare access** · All data is fictional.

## Why
In a small clinic, **the medical record is the patient's plastic bag of papers.** Every visit starts from zero: the story is told at the desk, then again to the doctor. Nobody knows the wait. Elders can't read the prescription. Clinic software never fixed this because it needs **typing**, and a busy small clinic has no time to type. **Voice fits how these clinics already work.**

## What's in the box
| Surface | Who | What it does |
|---|---|---|
| **Sahayak · waiting-room voice check-in** (`/kiosk`) | Walk-in patients | One big *Tap and speak* button, then a short spoken conversation: consent → phone → name → problem and since when → medicines and allergies → doctor → read-back. Books the next free slot and shows a **personal one-time QR** (10 minutes) to install the patient app. Danger signs trigger an emergency screen and alert the staff. |
| **Clinic workspace** (`/staff`) | Desk, doctors, owner | **Everyone:** *Speak to Bharat Doctor* (press `/`): ask or tell; changes are previewed and need confirmation. **Desk home = OPD Command Center** (Expected → Needs vitals → Ready → With doctor → Done) and **Vitals Mode**. **Desk:** a day/week calendar with one column per doctor, blocking with **automatic, ordered rescheduling**, the queue with honest wait estimates, typed or voice registration, vitals, a call list and exports. **Doctor:** a 10-second glance, "since last visit" trends, history, uploads, **Dictate Rx / Same as last time**, then **Approve & share**. **Owner:** today's numbers, setup and audit log. |
| **Patient app** (`/app`) | Patient + family | An installable web app, no app store. Today (token, queue, doctor status, moved-slot notices), Medicines (Taken ✓, reminders, running-out alerts, "I bought more"), Visits (prescription + **voice note in their language**, print/PDF, uploads), Notices. |

## Run it
```bash
docker compose up --build
```
Open **http://localhost:3000**. It starts with **no keys and no `.env`**: the seeded fictional clinic, typed intake, rules-based understanding and browser speech all work. Live-voice endpoints return `{"error":"key not set"}`.

To turn on live voice and AI understanding:
```bash
cp .env.example .env   # add SARVAM_API_KEY and (optionally) LLM_API_KEY
docker compose up --build
```
Without Docker (Node ≥ 22.13): `npm install && npm start`. Tests: `npm test` (57 tests, run with AI keys removed to prove the no-AI path). Full UAT runner: `node uat/run.mjs post`. Live provider check (needs keys): `node uat/live-e2e.mjs <db>`.

### Demo logins (fictional clinic)
| Who | PIN |
|---|---|
| Dr. Srinivas Rao (owner and doctor) | 1111 |
| Dr. Fatima Khan (paediatrician) | 2222 |
| Dr. Kiran Kumar (diabetologist) | 3333 |
| Swathi (front desk) | 4444 |
| Sahayak unlock | any staff PIN |
| Patient app | phone number + PIN = last 4 digits (e.g. 9848012345 / 2345); the family sets its own PIN on first use |

The owner can **Reset demo data** in *Clinic setup → Sahayak & demo* (disable with `ALLOW_DEMO_RESET=0`).

## 3-minute demo
1. **S1 · Lakshmi (Telugu, returning).**
   - At Sahayak she gives her number and is recognised: "Welcome back, Lakshmi garu". Her medicines and allergies are already on file.
   - Sahayak reads her problem back in her own words, books token 11, and shows a QR code.
   - Her son scans it, sets a PIN, and sees "You're next".
   - The desk adds vitals.
   - Dr. Rao opens the glance (sugar 262 → 210), taps *Same as last time*, dictates "Add Telma 40, 1-0-0, 30 days", and approves.
   - The son's phone gets the prescription and a **Telugu voice note**, plus reminders and a running-out alert.
2. **S2 · Ramesh (Hindi).** He says "सीने में बहुत दर्द" at Sahayak.
   - Fixed rules catch it before any AI, and the fixed 108 line is spoken.
   - Staff see a red alert, and Ramesh is pinned to the top of the queue.
3. **S3 · Doctor emergency.** The desk blocks Dr. Rao 6–7 PM.
   - Three patients move to 7:00, 7:15 and 7:30, in order, and each gets a notice.
   - The one who has never opened the app goes on the call list.
4. **S4 · New patient, typed at a noisy desk.**
   - The desk registers them for "Any doctor".
   - A token and a printable slip with QR and PIN are issued.
5. **S5 · Calendar.**
   - Scroll to tomorrow and cancel a booking; the patient is notified.
   - Block a surgery hour; the affected patients move automatically.

## How it works
```
Browser mic (hands-free end-of-speech) → 16 kHz WAV
  → Sarvam speech-to-text (saarika, auto language)
  → SAFETY RULES (danger signs in te/hi/kn/en, "need help", "what medicine?")   ← fixed rules, before any AI
  → Gemini (any OpenAI-compatible API) extracts fields, normalises drug names (डोलो छह सौ पचास → Dolo 650)
      ↳ rules fallback after 6 s, or when no key is set
  → fixed, reviewed lines in 4 languages → Sarvam text-to-speech (bulbul:v3) → browser speech fallback
```
- **Node 24 + Express**, one container on port 3000, **SQLite** (Node's built-in driver, no native build), server-sent events for live updates (≤ 3 s), an installable web app with an offline shell.
- **Scheduling is plain software:** slots, blocks, ordered auto-moves (same day, then the next working day marked *needs confirmation*, never urgent patients), and wait time = patients ahead × today's measured average consult time + doctor delay, rounded up to 5 minutes.
- **Prescription voice notes use fixed dose templates** ("1-0-1" → "morning one, night one") in 4 languages, generated only from the doctor-approved prescription.

| Path | What |
|---|---|
| `src/schedule.js` | Slots, booking, blocking + auto-move, doctor status, queue, wait time, calendar |
| `src/intake.js` | Kiosk/desk conversation engine (one question at a time, skips what's known) |
| `src/safety.js` | Danger-sign, help and advice-request rules (4 languages) |
| `src/understand.js` | LLM extraction + rules fallback, spoken phone numbers, vitals parsing |
| `src/rx.js` | Drafts, dictation → structured items, approval gate, versions, voice notes |
| `src/meds.js` | Medicine schedule, Taken/undo, adherence, running-out maths, reminder ticker |
| `src/lang.js` | Every patient-facing line + dose templates in te/hi/kn/en |
| `src/auth.js` | Staff PIN login (5 tries → 5-min lock), patient phone + PIN (5 → 15-min lock), kiosk lock, one-time QR |
| `src/routes/*` | Staff, intake/kiosk, patient and print APIs; roles enforced server-side |
| `public/` | `staff.html`, `kiosk.html`, `app.html` and their modules; no build step |
| `src/consult.js` | Consented consultation recording → source-tagged draft → private note |
| `docs/`, `uat/` | PRD, user stories, story coverage, UAT runner, results and the pilot validation checklist |

## Safety, privacy and trust
- **The doctor decides; the AI drafts.** Nothing reaches a patient until the doctor taps *Approve & share*. Drafts are labelled *Draft · not shared*. Unclear drug names must be confirmed. Re-approving is idempotent, and edits create a new version.
- **Danger signs are caught by rules before AI**, on voice and typed input. The AI may add a flag, never remove one. Urgent patients are never auto-moved.
- **No advice:** "What medicine should I take?" gets the fixed line "The doctor will help you with that."
- **Consent before recording.** Raw audio is never stored: it's transcribed and discarded. Only prescription voice notes are kept.
- **Every clinical fact shows its source** (patient · Sahayak, desk, doctor). Patient uploads are marked *not verified*.
- **Roles are enforced on the server.** Doctors see only their own patients and schedule. The desk can't open clinical notes. Every staff change is in the owner's audit log.
- **Sahayak resets itself** after the QR is used, after 60 seconds idle, or on *Done*. A QR works once, for 10 minutes. The token and PIN go in the URL fragment or on paper, never in server logs.

## Honest limitations
- **Demo data only.** On free AI tiers your data may be used to train models, so never use real patients with free-tier keys. A production deployment needs a security and privacy review (DPDP Act), clinical review of the danger-sign list and dose templates, and native-speaker review: **Kannada lines are marked pending review**, and Telugu/Hindi need a final pass.
- **PDF** = the browser's *Print → Save as PDF* on clean A4 layouts.
- **Notifications** are in-app (always), plus a system notification while the app is open. Background web push (a "should" item) is not included.
- **The microphone needs https** on a deployed server (localhost is fine). Live-voice accuracy has been checked with clean recordings in 4 languages, **not yet with real noisy voices** (see `docs/COVERAGE.md`).
- **Dose maths assumes tablets.** Syrups and fractional units need clinical review. Adherence is self-reported ("Taken" taps).
- **The plain-text PIN for printing** stays on the server only until the family sets its own PIN.

## Environment variables
See `.env.example`. All are optional.

| Variable | Purpose |
|---|---|
| `SARVAM_API_KEY` | Live speech-to-text and text-to-speech (`SARVAM_STT_MODEL`, `SARVAM_TTS_MODEL`, `SARVAM_SPEAKER`) |
| `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` | Any OpenAI-compatible chat API for extraction and prescription drafts (default: Gemini `gemini-3.5-flash-lite`) |
| `COOKIE_SECURE` | Set `1` behind https |
| `ALLOW_DEMO_RESET` | Set `0` to disable *Reset demo data* |
| `DAILY_STT_LIMIT`, `DAILY_TTS_LIMIT`, `DAILY_LLM_LIMIT` | Optional daily caps on paid provider calls for a public link (unset = unlimited); past a cap it falls back to typing, browser voice and rules |
| `DATA_DIR`, `DB_FILE` | Where SQLite, uploads and voice notes live (Docker volume `bd-data`) |

## Roadmap (finale)
- SMS OTP login (after DLT registration).
- WhatsApp delivery of prescriptions and voice notes.
- AI summaries of uploaded reports.
- Pharmacy and lab links.
- ABHA.
