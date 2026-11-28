# Bharat Doctor: Product Requirements (v1, Round 2)

> **Tell your story once.** A voice-first operating system for small Indian clinics. The front desk stops typing, the doctor sees what changed, and the patient takes the prescription home in their own language.

Owner: Sai (Product) · Build: Sai + Claude · Status: **Scope locked, 28 Nov 2026** · Submission: 30 Nov 2026

---

## 1. The problem

### How a small clinic runs today
A typical clinic has 1–3 doctors, 1 receptionist, 1 helper, a paper register or a software that someone types into, and payment by cash or UPI.

| Stage | Reality |
|---|---|
| Arrival | Name, age and phone go into a register or are **typed into software by hand**; a paper token is issued |
| Waiting | Crowded bench; nobody knows the wait; "When is doctor coming?" asked all day |
| Doctor's day | **Unpredictable**: late, emergencies, breaks. Patients are not told |
| Vitals | BP, weight and sugar are written on a slip, or not recorded |
| Consultation | A few minutes. The doctor **asks the history again**; the patient brings a **plastic bag of old papers** |
| Prescription | Handwritten. Doses are explained verbally and forgotten at home |
| At home | Elders can't read the prescription; medicines run out; follow-ups are missed |
| Back office | **No daily OPD picture**, no tracking, exporting patient details is painful |

### The insight
> **In a small clinic, the medical record is the patient's plastic bag.** The history lives with the patient, not the clinic, so every visit starts from zero.

Clinic software has not fixed this because it needs **typing**, and nobody in a busy small clinic has time to type. **Voice is the only input that fits how these clinics already work.** These clinics have a good name and loyal patients; they lack a system, not trust.

## 2. Users

| User | Who | Job to be done | Pays? |
|---|---|---|---|
| **Front desk** | Receptionist, often also takes vitals | Register patients fast, keep the queue moving, answer "how long?" | No |
| **Doctor** | 1–3 per clinic, often also the owner | See the patient's story and history instantly; write prescriptions fast | **Yes (buyer)** |
| **Owner** | Doctor-owner or manager | Know how the clinic is doing; set up doctors and timings | **Yes** |
| **Patient** | Any age; many elders; Telugu/Hindi/Kannada/English | Be seen on time, be understood, follow the treatment | No, never |
| **Family member** | Son/daughter managing an elder's care | Track the parent's visits and medicines | No |

**Personas used in the demo:** Lakshmi (64, Telugu, diabetes + BP, monthly visits), Ramesh (52, Hindi, walks in with chest pain), Swathi (front desk), Dr. Rao (doctor and owner).

## 3. Goals and success metrics

| Goal | Metric | Target |
|---|---|---|
| Front desk stops typing | Time to register a patient | < 1 min (from ~3 min) |
| Doctor stops re-asking history | Doctor opens the summary before the consultation | ≥ 70% of consultations |
| Prescriptions are fast and accurate | Rx drafts approved with ≤ 1 edit | ≥ 70% |
| Patients understand their treatment | Patients who play the prescription voice note | ≥ 60% |
| Waiting is predictable | Patients told their wait time; complaints about waiting | 100% told; fewer desk questions |
| Voice works in real clinics | Registration fields correct from voice (noisy, real voices) | ≥ 8 of 10 |

**Non-goals (v1):** diagnosis or medical advice of any kind; billing/payments; pharmacy or lab integration; telephony; WhatsApp/SMS.

## 4. Product principles
1. **Voice where people already talk; a tap where typing is faster.** Never force voice.
2. **The doctor decides. The AI drafts.** No prescription reaches a patient without the doctor's approval.
3. **Rules before AI for safety.** Danger signs are caught by fixed rules, never left to a model.
4. **Every fact shows its source.** Patient-reported, desk, or doctor. Unclear words are highlighted, never silently guessed.
5. **The clinic's brand, not ours.** The clinic's name is on every patient-facing screen.
6. **Nothing breaks when AI fails.** Queue, schedule, records and reminders are plain software; AI failures fall back to rules or manual entry.
7. **One loop, done well.** Desk → Doctor → Patient, end to end, before anything else.

## 5. The end-to-end journey

```
 SETUP (once)          ① REGISTER            ② WAIT               ③ CONSULT              ④ AFTER THE VISIT        ⑤ DAY END
 Owner adds doctors,   Desk sends walk-in    Patient sees          Doctor sees glance +   Patient app: Rx +        Owner: Today's OPD,
 days, timings  ───►   to the waiting-room   position + wait ───►  since last visit;  ──► voice note, reminders, ► summary, export
                       KIOSK; patient talks; Doctor status /       dictates Rx; AI        running-out alert,
                       token booked; scans   slot blocks move      drafts; doctor         uploads, follow-up
                       QR → patient app      patients automatically approves
```

**Walk-in flow (no phone calls anywhere):** patient asks the desk → desk: *"Please tell the assistant in the waiting room; your token comes to your phone"* → patient talks to the kiosk (4–5 questions) → slot booked → scans the QR → patient app installed → notifications and prescription arrive in the app. The desk works from a **calendar** (day/week, per doctor) and can register by typing.

## 6. Features and requirements
*Priority: **M** = must for Round 2, **S** = should (if time allows), **F** = finale.*

### M1. Clinic setup (owner) · M
- Clinic name, logo (optional), address, languages.
- Add any number of doctors: name, speciality.
- Per doctor: working days (any of Mon–Sun), one or more sessions per day (e.g. 10:00–13:00 and 17:00–21:00), slot length (10/15/20 min).
- Slots are generated automatically from the schedule.
- **Accept:** an owner sets up a clinic with 3 doctors on different days in under 5 minutes; slots appear on the desk immediately.

### M2. Slot engine, blocking and automatic rescheduling · M
- Anyone on staff (desk, owner) or the doctor can **block** a time range for a doctor with a reason (*emergency, surgery, break, leave*).
- Booked patients in the blocked range are moved automatically:
  1. to the next free slots **of the same doctor on the same day, keeping their order**;
  2. if the day is full, to the **next working day** of that doctor, marked **"needs confirmation"**;
  3. the desk may instead reassign to another doctor.
- Each moved patient gets a notice: *"Dr. Rao has an emergency. Your 6:15 PM slot moved to 7:00 PM."* with **OK** / **Pick another time**.
- Staff see *"3 patients moved"*; patients without the app appear in a **"Call these patients"** list.
- **Appointment calendar** (like Google Calendar): Day view (columns = doctors) and Week view; scroll dates; appointment counts per doctor; click to book, check in, reschedule, cancel; select a range to block.
- **Doctor status** (one tap): *Arrived · Running late (15/30/60 min) · Break · Emergency · Done for today*. All wait times update instantly.
- **Accept:** blocking 18:00–19:00 with 3 bookings moves all 3 in order, creates 3 notices, and updates every wait time with no manual step.

### M3. Registration intake (kiosk first, desk as backup) · M
*The voice intake below runs mainly on the waiting-room kiosk (M10). The desk registers by typing and can run the same voice intake as a backup.*
- **🎤 Voice:** one tap; the patient speaks in Telugu, Hindi, Kannada or English (mixed is fine). The app fills name, age, phone, complaint, duration, current medicines, allergies.
- **⌨️ Manual:** the same form, typed. Voice and typing can be mixed; any field can be fixed with one tap.
- **Returning patient:** recognised by phone number → *"Welcome back, Lakshmi garu"*; details and history pre-filled; only today's problem is asked.
- **Vitals:** spoken aloud ("BP 150/90, sugar 210, weight 68") or typed.
- **Token:** next free slot of the chosen doctor (or the earliest doctor available); a slip with token, time, doctor and a **QR + PIN** for the patient app.
- **Danger signs** (chest pain, breathlessness, heavy bleeding, fainting, stroke signs, seizure): the screen turns red, the patient is marked **URGENT** and moved to the front, and the doctor is alerted. Detected by rules first.
- Medicine names are normalised to standard spelling with strength (*"डोलो छह सौ पचास" → Dolo 650*); unclear names become a choice ("Telma or Thyronorm?") or are highlighted.
- **Accept:** a returning patient is registered by voice in under 1 minute; a new one in under 2; chest pain triggers URGENT in every language.

### M4. Queue and live wait time · M
- One clear status flow for every patient: **Registered → Vitals → Waiting → With doctor → Prescription → Done** (plus Urgent, No-show).
- Wait time = patients ahead × today's actual average consultation time for that doctor + doctor status delay.
- Queue board on the desk; position and wait on the patient's app.
- **Accept:** wait time changes within seconds of a status change or a doctor delay.

### M5. Doctor workspace · M
- **Glance (10 seconds):** 5 lines: complaint, duration, current medicines, allergies, vitals; danger signs at the top in red.
- **Since last visit:** vitals trend (BP, sugar, weight), last diagnosis note, last prescription, adherence ("took 80% of doses").
- **History:** all past visits; uploads from patient/desk, each tagged with source and time.
- **Dictate Rx:** the doctor speaks for ~20 seconds (*"Continue Metformin 500, 1-0-1, 30 days. Add Telma 40, 1-0-0. Review in 1 month."*). The AI drafts structured items: drug, strength, dose pattern (1-0-1), food timing, days, quantity; plus advice and follow-up date. Unclear items are highlighted.
- **Same as last time:** one tap copies the last prescription for editing.
- **Approve:** nothing is shared until the doctor taps **Approve**. Then the patient's app gets the prescription, the voice note and the reminders.
- Doctor notes (text or voice). Full consultation recording is **F** (optional, off by default).
- **Accept:** a repeat patient's prescription is approved in under 30 seconds.

### M6. Patient app (installable web app, no app store) · M
- **Login:** phone number registered at the OPD + 4-digit PIN printed on the token slip (the QR fills both). *SMS OTP is F (needs DLT registration).*
- **Today:** token, doctor, slot, live position and wait, doctor status, slot-moved notices with OK / Pick another time.
- **My visits:** summary, prescription, **voice note in my language** (replay any time), reports.
- **Medicines:** a schedule from the approved prescription (morning/afternoon/night), **Taken ✓** button, and a **running-out alert** (quantity ÷ doses per day; alert 3 days before; "I bought more" resets it).
- **Reminders:** medicine times (max 3 a day, patient can change times), follow-up date.
- **Upload:** photos/PDFs of old prescriptions and reports; a voice note ("vomiting since yesterday") transcribed for the doctor. Tagged "Added by patient".
- **Family:** anyone with the QR + PIN (e.g. a son) can install and follow the same record.
- Works on Android and iPhone (iPhone notifications need "Add to Home Screen").
- **Accept:** an elder hears their prescription in Telugu within 1 minute of the doctor's approval.

### M7. Notifications · M (push is S)
| Event | Patient | Staff |
|---|---|---|
| Token booked | slot + wait | — |
| Doctor late / slot blocked / moved | new time, OK / change | "N moved" + call list |
| Almost your turn | "2 ahead, please come in" | — |
| Prescription approved | Rx + voice note | — |
| Medicine time / running out / follow-up | ✅ | — |
| Danger sign at registration | — | red alert to doctor |

Channels: **in-app always**; phone notifications via web push (Android first). No WhatsApp/SMS in v1.

### M8. Owner: Today's OPD · M
- Live: patients registered, waiting, seen, urgent; per-doctor queue; average wait; average consultation time.
- Day summary: new vs repeat, no-shows, follow-ups due tomorrow, voice notes played.
- **Export:** patients and visits for any date range as **Excel (CSV) and PDF**.

### M9. Roles and access · M
- One app, the same design for everyone; each role sees what it needs.
- **Owner:** everything + setup. **Doctor:** own queue, own patients, own slots. **Desk:** all queues, registration, blocking, call list.
- Staff log in with a name + PIN. Every change is logged (who, what, when).

### M10. Waiting-room kiosk · M
- Any tablet or laptop in the waiting room runs in **kiosk mode** (staff PIN to enter and exit, full screen).
- Welcome screen with the clinic's brand, one big **"Tap and speak"** button, a listening animation and large captions in the patient's language.
- 4–5 questions (consent, phone, name/age, problem, since when, medicines, allergies, doctor) with read-back; phone number confirmed on a big number pad.
- Books the next free slot automatically; the booking appears on the desk calendar "via kiosk".
- Shows a **personal one-time QR** with 3 illustrated steps (scan → open → add to home screen); scanning opens the patient app linked to this patient, who sets a PIN and allows notifications.
- Resets after the QR is used or 60 s idle; "Prefer to type?" for private details; "Need help?" alerts the desk; danger signs alert the desk and doctor.

## 7. Voice and AI design

```
Mic (hands-free, detects end of speech) → 16 kHz audio
  → Sarvam speech-to-text (saarika, auto language, code-mixing)
  → Safety rules (danger signs, "human please")      ← fixed rules, no AI
  → Gemini: extract fields as JSON, normalise drug names (fallback: rules / manual)
  → Reviewed fixed lines (consent, emergency, hand-off) in te/hi/kn/en
  → Sarvam text-to-speech (bulbul v3) for prompts and the prescription voice note
```

| Part | Provider (tested 28 Nov) | Measured | If it fails |
|---|---|---|---|
| Speech-to-text | Sarvam `saarika:v2.5` | ~0.4–0.5 s; exact on clean Telugu/Hindi/Kannada/English | Typed entry |
| Text-to-speech | Sarvam `bulbul:v3`, voice `kavya` | ~1.8 s | Browser voice |
| Understanding | Gemini `gemini-3.5-flash-lite` (any OpenAI-compatible API) | ~0.7–1.1 s | Rules + manual, after 6 s |

- **Prescription voice note:** dose wording comes from a **fixed template** (1-0-1 → "morning one, night one"), never free AI text. The AI may only write the friendly greeting.
- **Language:** detected from how the patient speaks (from the script if the provider doesn't label it) and saved as their preferred language.
- **Known limits:** accuracy drops with noise, elders' speech and accents; drug names may be misheard → highlights + one-tap fixes + doctor approval.

## 8. Safety, privacy and compliance
- Spoken consent before recording; without consent, nothing is stored.
- The AI never diagnoses, advises or prescribes. Only a registered doctor's approved prescription reaches a patient.
- Danger signs → "Go to the nearest hospital / call 108" + URGENT on the desk.
- Audio is deleted after transcription; only text is kept.
- Data minimisation and purpose limitation (India's DPDP Act, 2023); patient access by phone + PIN; staff actions logged.
- **Hackathon build uses fictional demo data only.** The free Gemini tier may use data to improve Google's models, so real patient data requires the paid tier.

## 9. Architecture
- **One container:** Node 20 + Express; `docker compose up` on port 3000.
- **Storage:** SQLite file (survives restarts); seeded with a fictional clinic, 3 doctors and patients with history.
- **Live updates:** server-sent events to the desk, doctor and patient screens.
- **Patient app:** installable web app (manifest + service worker, offline view of visits and medicines); web push with VAPID keys.
- **Starts with no keys:** demo mode with seed data and scripted voice demos; "key not set" for live voice.
- **Data model:** Clinic · Doctor · Schedule · Block · Appointment (token, slot, status) · Patient (phone, PIN, language) · Visit · Vitals · Prescription + items · Attachment · MedicineSchedule · DoseLog · Notice · Staff · AuditLog.

## 10. Dependencies and cost

| Dependency | Hackathon cost | At scale | Risk and mitigation |
|---|---|---|---|
| Sarvam (STT + TTS) | Free credits | ~₹1–2/min audio | Models get retired (bulbul v2 was, in Nov 2026) → model is config, not code |
| Gemini (understanding) | Free tier | < ₹0.20 per patient | Rate limits / model retirement → any OpenAI-compatible provider; rules fallback |
| Hosting | ₹0 (existing server) or ~₹450/mo | ~₹1–2k/mo | Single container, portable |
| HTTPS (needed for the mic) | Free | Free | — |
| Web push | Free | Free | iPhone needs home-screen install → in-app reminders always visible |

**Business model:** the clinic pays, never the patient. ~₹1,999 per doctor per month. Estimated AI cost per patient visit: about ₹3–5.

## 11. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Doctors won't dictate prescriptions | High | "Same as last time" + tap-to-edit; voice is optional |
| Voice accuracy at a noisy desk | High | Manual entry always available; highlights; target 8/10 tested on real voices |
| Elders won't install or scan | Medium | The desk plays the voice note before they leave; family installs the app |
| Wrong drug or dose reaches a patient | Critical | Doctor approval required; fixed dose template; unclear items highlighted |
| AI or speech provider outage | Medium | Rules/manual fallbacks; the non-AI half of the product keeps working |
| Notifications not delivered | Medium | In-app list always shows reminders and notices; desk call list |

## 12. Scope

| Round 2 (30 Nov) | Finale (13 Dec) | Later |
|---|---|---|
| M1–M10 above | SMS OTP login, WhatsApp delivery, full consultation listening, AI summary of uploaded reports | Telephony agent, pharmacy/lab integration, ABHA, payments, multi-branch |

## 13. Build plan

| When | Build | Done when |
|---|---|---|
| Sat 28 | SQLite + data model; setup (M1); slot engine + blocking + auto-move (M2); calendar + blocking; registration intake (M3); waiting-room kiosk (M10); queue + doctor status (M4) | Block a slot and watch 3 patients move |
| Sun 29 | Doctor workspace + Dictate Rx + approve (M5); patient app + medicines + reminders (M6, M7); Today's OPD + export (M8); roles (M9); deploy with HTTPS | Lakshmi registers → doctor approves → her phone plays the Telugu voice note |
| Mon 30 | Real-voice test (10 recordings), deck PDF, 3-minute video, fresh-clone test, submit by 6 PM | All submission gates green |

**Submission gates:** public repo; `docker compose up` works with no keys and shows the app; `.env.example`; ≥ 300 lines written during the hackathon; video ≤ 3 min; deck covering problem/solution, users and market size, dependencies and cost risk, go-to-market.

## 14. Open questions (to validate with real clinics)
1. What share of patients are repeat visits? (Hypothesis: the majority, mostly chronic conditions.)
2. Will doctors speak the prescription aloud? (The riskiest assumption.)
3. Do patients and families play the voice note?
4. Will a clinic commit to a 1-month trial at ₹1,999/doctor/month?
