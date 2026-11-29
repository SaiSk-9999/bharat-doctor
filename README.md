# Bharat Doctor 5.0 · Hackathon candidate 1

A clinic workspace for small Indian practices, built for Scaler’s India Runs on Voice hackathon. Follow one fictional outpatient visit from booking and check-in to a clinician-approved prescription, verified checkout and the next appointment.

## Start a fresh clone

With Docker and the Compose plugin running, use exactly:

```sh
docker compose up
```

Open **<http://localhost:3000>**. No `.env`, API key, database setup or migration command is required. Docker needs the public `node:24-alpine` base image and a free port 3000. The build installs the dependencies pinned in `package-lock.json` from the bundled integrity-checked npm cache. Compose creates the SQLite and media volume and seeds the fictional Rao Family Clinic.

| Surface | What to try |
| --- | --- |
| [/](http://localhost:3000/) | Landing page, candidate demo video and clinic registration of interest |
| [/staff](http://localhost:3000/staff) | Today, patient search, check-in, vitals, consultation, prescriptions and Billing |
| [/kiosk](http://localhost:3000/kiosk) | Waiting-room check-in with a typed form or conversation |
| [/app](http://localhost:3000/app) | Home, Appointments, Care and Records. Book a slot, show a visit QR or read an approved prescription. |

### Fictional demo logins

| Account | Sign-in |
| --- | --- |
| Front desk, Swathi | PIN `4444` |
| Owner and clinician, Dr. Srinivas Rao | PIN `1111` |
| Doctor, Dr. Fatima Khan | PIN `2222` |
| Doctor, Dr. Kiran Kumar | PIN `3333` |
| Kiosk unlock | PIN `4444` |
| Patient, Lakshmi Devi | `9848012345` and PIN `2345`; follow the PIN change screen if prompted |

Use fictional records only. New fictional phone signups use the last four digits of the phone as the demo verification code.

## What this candidate supports

- Book a slot, generate a token, and check in using a single-use visit QR. Staff can register a patient without a mobile number and print a token slip.
- Record vitals and patient-reported symptoms, review visit history, and prepare editable consultation and prescription drafts. The assigned clinician must approve the prescription before it reaches the patient.
- Issue visit bills, record payments and verify them separately. Payment recording does not transfer money.
- Use clinic-scoped staff and patient accounts, find records, read approved prescriptions and book a revisit. Patient records stay out of persistent browser storage.
- Use Bharat Doctor in Telugu, Hindi, Kannada or English. The no-key configuration supports typed intake, rule-based assistant requests and readable prescription instructions. Device read-aloud depends on the browser’s speech support. Service-generated audio and microphone transcription require a speech provider. A configured language model can assist with drafting and language handling.

## Release materials and verification

- [Narrated candidate demo](public/demo/bharat-doctor-5.mp4) and [captions](public/demo/captions.vtt). The recording uses the no-key Compose app and fictional records.
- [Pitch deck (PDF)](docs/Bharat_Doctor_Pitch_Deck.pdf).
- [Release evidence and rollback](docs/HACKATHON_RELEASE.md).
- [Migration map](docs/BHARAT_DOCTOR_5.0_MIGRATION_MAP.md).

The regression suite passed **148/148**, including two integration tests run with isolated PostgreSQL. `npm test` without a PostgreSQL URL runs 146 tests and skips those two integrations. The no-key Compose acceptance additionally verifies the OPD journey over HTTP. To rerun it against a local fictional instance with free slots today, use `node uat/release-gate.mjs` on Node 24.

## Optional configuration

No values are needed for the default startup. See [.env.example](.env.example) for Compose-supported options. Server-only settings can be passed to a separate isolated deployment.

| Variables | Purpose |
| --- | --- |
| `SARVAM_API_KEY`, `SARVAM_STT_MODEL`, `SARVAM_TTS_MODEL`, `SARVAM_SPEAKER` | Optional microphone transcription and synthesized speech |
| `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` | Optional OpenAI-compatible provider for intent extraction and drafting |
| `DAILY_STT_LIMIT`, `DAILY_TTS_LIMIT`, `DAILY_LLM_LIMIT` | Optional daily provider-use limits |
| `COOKIE_SECURE`, `DEMO_MODE`, `ALLOW_DEMO_RESET` | HTTPS cookies, demo labels, demo reset availability |
| `PORT`, `DATA_DIR`, `DB_FILE` | Server port and SQLite and media paths |
| `OTP_MODE`, `FOUNDER_KEY`, `LEADS_DATABASE_URL` | OTP mode, private founder access and optional lead backup |
| `BHARAT_REPORT_DATABASE_URL`, `BHARAT_MIGRATION_DATABASE_URL` | Protected report storage and isolated migration/integration tests |

## Limitations

This is a hackathon candidate for fictional data. The clinical runtime is SQLite. PostgreSQL rehearsal and protected report storage do not switch the application’s clinical runtime. Production caregiver delegation, real OTP operations, device installation and clinical and language review remain open. The no-key release checks exercise typed input and readable instructions. This candidate’s external speech service was not verified with real provider credentials.

### Guided evaluator experience (5.0)
Open `/experience` to follow one isolated fictional OPD visit across patient, front desk, clinician, owner and continued care. The homepage “Experience Bharat Doctor” and floating assistant open the journey. Real domain records, explicit confirmations and verified outcomes are used throughout. The guided intent set supports English example commands and text without API keys; browser voice is optional. See [guided review instructions, limitations and security boundaries](docs/EXPERIENCE_MODE.md).
