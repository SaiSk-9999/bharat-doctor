# Bharat Doctor: End-to-End User Stories (agent build spec)

Source of truth for building v1 (Round 2). Read with `docs/PRD.md`.
Every story has an ID, a priority and testable acceptance criteria (AC). Build in ID order within each epic. A story is **done** only when every AC passes.

**Priority:** `M` = must for Round 2 · `S` = should, if time allows · `F` = finale, do not build now.

---

## 0. Global rules (apply to every story)

| Rule | Detail |
|---|---|
| Time | All times are IST (Asia/Kolkata). Dates as `YYYY-MM-DD`, times as `HH:MM` 24h; display 12h ("6:15 PM") |
| Languages | `te-IN`, `hi-IN`, `kn-IN`, `en-IN`. The UI chrome is English; anything spoken to or written for the patient is in the patient's language |
| Roles | `owner`, `doctor`, `desk`, `patient` (family members use the patient login) |
| Appointment status | `registered → vitals → waiting → with_doctor → rx_pending → done`, plus `urgent`, `no_show`, `cancelled`, `needs_confirmation` |
| Sources | Every clinical fact stores `source`: `patient` / `desk` / `doctor` / `ai_draft`, plus `created_by` and `created_at` |
| Safety | The AI never diagnoses, advises or prescribes. Only a doctor-approved prescription reaches a patient. Danger signs are detected by rules before any AI |
| No keys | `docker compose up` with no `.env` must start, show the app with seeded fictional data, and return `"key not set"` for live-voice endpoints |
| Fallbacks | No LLM or LLM error/timeout (6 s) → rules + manual. No/failed TTS → browser speech. No STT → typed input |
| Data | Fictional seed data only. Persist in SQLite. Audio is deleted after transcription |
| Audit | Every create/update/delete by staff writes an audit row (who, what, when, before/after) |
| Live updates | Desk, doctor and patient screens update within 3 s of any change (server-sent events) |

---

## E1. Clinic setup and access

**US-1.1 · Clinic profile · M**
As an **owner**, I want to set my clinic's name, address and logo, so that patients see my clinic's brand everywhere.
- AC1: Given setup, when I save name + address (logo optional), then the name appears on the desk, doctor and patient screens and on the token slip.
- AC2: The patient app header shows the clinic's name, never "Bharat Doctor" as the brand (a small "powered by" footer is allowed).

**US-1.2 · Add doctors · M**
As an **owner**, I want to add any number of doctors with name and speciality, so that the clinic can run more than one OPD.
- AC1: I can add, edit and deactivate doctors. A deactivated doctor gets no new bookings; existing bookings stay visible.
- AC2: At least 1 doctor is required before registration works.

**US-1.3 · Doctor schedule · M**
As an **owner**, I want to set each doctor's working days, sessions and slot length, so that slots are created automatically.
- AC1: Per doctor: any subset of Mon–Sun; one or more sessions per day (e.g. 10:00–13:00 and 17:00–21:00); slot length 10/15/20 min.
- AC2: Slots are generated for today + the next 14 days; changing the schedule regenerates future free slots without touching booked ones.
- AC3: Sessions on the same day cannot overlap (validation error shown).

**US-1.4 · Staff accounts and roles · M**
As an **owner**, I want to add staff with a role and a 4-digit PIN, so that each person sees only what they need.
- AC1: Roles: owner (everything + setup), doctor (own queue, own patients, own slots), desk (all queues, registration, blocking, call list).
- AC2: Login = pick name + PIN. 5 wrong PINs → 5-minute lock.
- AC3: A doctor role is linked to exactly one doctor profile.
- AC4: Seed data includes one owner, 3 doctors and one desk user, with PINs documented in the README.

---

## E2. Schedule, blocking and automatic rescheduling

**US-2.1 · See the day's slots · M**
As **desk staff**, I want to see each doctor's slots for any day (free, booked, blocked), so that I can book quickly.
- AC1: Day view per doctor with colour-coded slots; today by default; date switcher.

**US-2.2 · Block a time range · M**
As a **doctor or any staff member**, I want to block a time range for a doctor with a reason, so that patients are not booked when the doctor is unavailable.
- AC1: Select doctor, date, start–end, reason (`emergency`, `surgery`, `break`, `leave`, `other`). Doctors can block only their own slots; desk and owner can block any doctor.
- AC2: Blocked slots cannot be booked. A block can be removed; removing it frees the slots but does not move patients back.

**US-2.3 · Automatic rescheduling of affected patients · M**
As a **patient**, I want my booking moved automatically when the doctor becomes unavailable, so that I am not left waiting for nothing.
- Rule (in this order):
  1. Collect affected appointments in slot order.
  2. Move each to the next free slot of the **same doctor, same day**, after the block ends, preserving order.
  3. If no free slot remains that day, move to the earliest free slot on the doctor's **next working day** and set status `needs_confirmation`.
  4. Urgent appointments are never moved automatically; they are flagged to staff.
- AC1: Given 3 bookings at 18:00, 18:15, 18:30 and a block 18:00–19:00, when the block is saved, then they move to the first 3 free slots from 19:00 in the same order.
- AC2: Each moved patient receives a notice (US-9.1) with old time, new time and reason in their language, with **OK** and **Pick another time**.
- AC3: Staff see a banner "3 patients moved" with the list; patients who have never opened the app appear in **Call these patients** (US-9.3).
- AC4: The desk can manually reassign any affected patient to another doctor instead.
- AC5: The whole operation is one transaction; on failure nothing moves.

**US-2.4 · Patient picks another time · M**
As a **patient**, I want to choose a different free slot after my booking was moved, so that the new time suits me.
- AC1: "Pick another time" shows that doctor's free slots for today + next 3 working days; choosing one rebooks and clears `needs_confirmation`.

**US-2.6 · Appointment calendar · M**
As **desk staff**, I want a calendar of all appointments (like Google Calendar), so that I can plan any day for any doctor.
- AC1: Views: **Day** (columns = doctors, rows = time) and **Week** (per doctor); a date strip to scroll days and a date picker to jump.
- AC2: Each day shows the number of appointments per doctor; each slot shows free / booked (name, token) / blocked (reason) / urgent.
- AC3: Filter by doctor; "Today" button returns to today.
- AC4: Click a free slot → book (manual form). Click a booked slot → view, check in, reschedule, or cancel. Click and drag across slots (or pick a range) → block (US-2.2).
- AC5: Live: kiosk bookings and changes appear within 3 s, marked "via kiosk".

**US-2.7 · Cancel an appointment · M**
As **desk staff**, I want to cancel an appointment with a reason, so that the slot is freed.
- AC1: Status `cancelled`, the slot becomes free, the patient gets a notice; cancelled appointments stay visible (struck through) on the calendar.

**US-2.5 · Doctor status · M**
As a **doctor or desk staff**, I want to set the doctor's status in one tap, so that every patient's wait time is honest.
- AC1: Statuses: `not_arrived`, `arrived`, `running_late` (15/30/60 min), `break`, `emergency`, `done_for_today`.
- AC2: Changing status updates all wait times (US-4.2) and notifies waiting patients of that doctor when the delay changes by ≥ 15 min.
- AC3: `done_for_today` with patients still waiting → prompt staff to move them (uses US-2.3 rules).

---

## E3. Registration intake (shared by the kiosk and the desk)

> **Where voice lives:** the main voice intake happens at the **waiting-room kiosk (E13)**. The front desk's main tool is the calendar + typed registration; the desk can also start the same voice intake on its own device as a backup (kiosk busy, or a patient who needs help). The intake logic in US-3.1 to US-3.9 is shared by both.

**US-3.1 · Register by voice · M**
As **desk staff**, I want to tap one button and let the patient speak, so that the registration form fills itself.
- AC1: Tap 🎤 → hands-free listening; end of speech detected automatically; tap again to stop early.
- AC2: Speech → Sarvam STT → safety rules → LLM extraction → fields: name, age, gender (optional), phone, complaint, duration, current medicines, allergies, preferred language.
- AC3: Multiple fields in one sentence are all captured ("fever for 3 days, taking Dolo 650" fills complaint, duration and medicines).
- AC4: Missing fields are asked next, in the patient's language, with the reviewed fixed lines; questions already answered are skipped.
- AC5: Before saving, the app reads back a short summary in the patient's language and the patient confirms ("yes" / correction).
- AC6: Spoken consent is asked first; "no" → nothing stored, form cleared.

**US-3.2 · Register by typing · M**
As **desk staff**, I want to type the same form, so that I can register when it's noisy or faster to type.
- AC1: Same form and validation as voice. Required: name, phone (10 digits), doctor. Everything else optional.
- AC2: Voice and typing can be mixed in one registration; any field can be edited with one tap before saving.

**US-3.3 · Recognise a returning patient · M**
As **desk staff**, I want the app to find a patient by phone number, so that returning patients never repeat their story.
- AC1: When a phone number matching an existing patient is entered or spoken, show "Welcome back, {name}" with last visit date, conditions and current medicines pre-filled.
- AC2: Multiple patients on one phone (family) → pick from a list or add a new person.
- AC3: For a returning patient, only today's complaint, duration and vitals are asked.

**US-3.4 · Capture vitals · M**
As **desk staff**, I want to say or type vitals, so that the doctor sees trends.
- AC1: Spoken "BP 150 by 90, sugar 210, weight 68" → BP 150/90, sugar 210 mg/dL, weight 68 kg.
- AC2: Out-of-range values (e.g. BP > 250 systolic) are highlighted for confirmation, not rejected.

**US-3.5 · Normalise medicine names · M**
As a **doctor**, I want medicines written in standard spelling with strength, so that I can read them at a glance.
- AC1: "डोलो छह सौ पचास" → "Dolo 650"; "టెల్మా నలభై" → "Telma 40".
- AC2: An unclear name becomes a choice question ("Telma or Thyronorm?") or is saved with a yellow "unsure" highlight. Never silently guessed.
- AC3: Patient-reported medicines are tagged `source: patient`.

**US-3.6 · Token and slip · M**
As **desk staff**, I want a token and a printable slip, so that the patient knows their turn and can open their record.
- AC1: Token = next number for that doctor today; slot = the next free slot of the chosen doctor (or the earliest available doctor if "any doctor").
- AC2: Slip shows clinic name, token, doctor, time, and a QR code that opens the patient app with phone + PIN pre-filled; the PIN is also printed.
- AC3: A new patient gets a random 4-digit PIN on first registration; it stays the same on later visits unless staff resets it.

**US-3.7 · Danger signs at registration · M**
As a **doctor**, I want danger signs flagged instantly, so that an emergency is never left in the queue.
- AC1: Words for chest pain, breathlessness, heavy bleeding, fainting/unconsciousness, stroke signs, seizure (te/hi/kn/en) are matched by rules before the LLM; the LLM may add a flag but never remove one.
- AC2: On a flag: desk screen turns red, patient status = `urgent`, moved to the top of that doctor's queue, the doctor's screen shows an alert, and the patient hears the fixed line advising hospital / 108.
- AC3: Works in all 4 languages and in typed entry.

**US-3.8 · Noisy or unclear speech · M**
As **desk staff**, I want the app to cope with noise, so that registration never gets stuck.
- AC1: Unclear or empty speech → asks again once, slowly; second failure → switches that field to typing with a hint.
- AC2: No speech for 8 s → "Please speak now", then falls back to typing.

**US-3.9 · Kannada · M**
As a **Kannada-speaking patient**, I want to be asked and answered in Kannada.
- AC1: All fixed lines exist in `kn-IN`; if the STT returns no language, detect it from the script.
- AC2: Lines are marked "pending native review" until a Kannada speaker approves them.

---

## E4. Queue and live wait time

**US-4.1 · Queue board · M**
As **desk staff**, I want one queue per doctor with clear statuses, so that nothing is missed.
- AC1: Columns: token, name, age, complaint (short), status, wait, flags (urgent, returning, uploads).
- AC2: Staff can move a patient through statuses with one tap; `no_show` after 15 min past slot is suggested, not automatic.
- AC3: Urgent patients are always at the top.

**US-4.2 · Wait time · M**
As a **patient**, I want to know my position and wait, so that I don't crowd the desk.
- Rule: `wait = (patients ahead of me) × (today's average consultation minutes for this doctor; default = slot length) + (doctor delay from status)`. Round up to 5 min.
- AC1: Shown on the desk queue and the patient app as "4th · about 25 min".
- AC2: Recalculated on every status change, block, doctor-status change and completed consultation.

**US-4.3 · Your turn is near · S**
As a **patient**, I want a notice when 2 patients are ahead, so that I can come back in time.
- AC1: Fires once per appointment when position becomes ≤ 2.

---

## E5. Doctor workspace

**US-5.1 · My queue · M**
As a **doctor**, I want to see only my patients for today in order, so that I can call the next one.
- AC1: "Call next" sets the next patient to `with_doctor` and opens their glance.

**US-5.2 · 10-second glance · M**
As a **doctor**, I want a 5-line summary before the patient sits down, so that I don't re-ask the history.
- AC1: Shows: complaint + duration, current medicines, allergies, today's vitals, danger flags (red, top). Each line shows its source tag.
- AC2: Unsure words are highlighted; the original-language transcript is one tap away.

**US-5.3 · Since last visit · M**
As a **doctor**, I want to see what changed since the last visit, so that I can manage chronic patients quickly.
- AC1: Vitals trend (last 5 visits: BP, sugar, weight) as numbers with up/down arrows.
- AC2: Last prescription, last doctor note, follow-up compliance (came on time / late / missed), dose adherence % from Taken taps (US-8.2).

**US-5.4 · Full history and uploads · M**
As a **doctor**, I want every past visit and every upload, tagged by who added it, so that I can trust what I read.
- AC1: Timeline of visits; uploads (images/PDF/voice notes) with `Added by patient/desk/doctor` and date.
- AC2: Patient uploads are visually marked "not verified" until the doctor opens them.

**US-5.5 · Dictate the prescription · M**
As a **doctor**, I want to speak the prescription for ~20 seconds, so that I don't write it by hand.
- AC1: Tap 🎤, speak e.g. "Continue Metformin 500, 1-0-1, 30 days. Add Telma 40, 1-0-0, 30 days. Avoid sugar. Review in 1 month."
- AC2: The draft is structured items: `drug`, `strength`, `form` (tab/cap/syrup), `dose_pattern` (morning-afternoon-night, e.g. `1-0-1`), `food` (before/after/any), `days`, `quantity` (computed = doses per day × days, editable); plus `advice`, `tests`, `follow_up_date`.
- AC3: Every item is editable inline; unclear items highlighted; the draft is tagged `ai_draft` until approved.
- AC4: Without an LLM, the doctor can add items by typing with drug-name autocomplete from previously used names.

**US-5.6 · Same as last time · M**
As a **doctor**, I want to copy the last prescription in one tap, so that refills take seconds.
- AC1: Copies all items with new dates into an editable draft.

**US-5.7 · Approve and share · M**
As a **doctor**, I want nothing shared until I approve, so that I stay in control.
- AC1: **Approve** locks the prescription (version 1), sets the visit to `done`, and triggers: patient app update, voice note generation (US-6.1), medicine schedule (US-8.1), follow-up reminder.
- AC2: After approval, edits create a new version; the patient sees the latest and a "Prescription updated" notice.
- AC3: Approval records doctor id + timestamp.

**US-5.8 · Doctor notes · M**
As a **doctor**, I want to add a short note by voice or text, so that the next visit has context.
- AC1: Notes are private to clinic staff (not shown to the patient) unless marked "share with patient".

**US-5.9 · Full consultation listening · F**
Optional ambient recording of the whole consultation with a summary. Do not build now.

---

## E6. Prescription output and voice note

**US-6.1 · Voice note in my language · M**
As a **patient (often an elder)**, I want to hear my prescription in my language, so that I take my medicines correctly.
- AC1: Generated after approval with Sarvam TTS in the patient's preferred language.
- AC2: Dose wording comes from a **fixed template**, not free AI text. Template per item: "{drug}: {morning phrase}, {afternoon phrase}, {night phrase}, {food phrase}, for {days} days." `1-0-1` → "morning one, night one" (in te/hi/kn/en).
- AC3: Ends with the follow-up date and "Call the clinic if you feel worse."
- AC4: Desk can tap **Play for patient** to play it at the desk before the patient leaves.
- AC5: If TTS fails, the app shows the text and the browser reads it aloud.

**US-6.2 · Printable / downloadable prescription · M**
As a **patient**, I want a clean prescription I can show at a pharmacy, so that the pharmacist reads it correctly.
- AC1: A4 printable view and PDF download: clinic header, doctor name + registration number field, patient, date, items in a table, advice, follow-up, "Approved digitally by {doctor} at {time}".

---

## E7. Patient app (installable web app)

**US-7.1 · Log in with my phone number · M**
As a **patient or family member**, I want to log in with the phone number from my OPD visit, so that I can see my records without an app store.
- AC1: Phone + 4-digit PIN; the kiosk's one-time QR (US-13.5) or the QR on the slip logs the patient in directly. Stay logged in on the device for 90 days.
- AC2: If several family members share a phone, show a "Who are you?" picker.
- AC3: Installable (manifest + service worker); works offline for already-loaded visits and medicines.
- AC4: 5 wrong PINs → 15-minute lock; desk can reset the PIN.

**US-7.2 · Today · M**
As a **patient**, I want to see my token, doctor, slot, position, wait and doctor status, so that I know when to come in.
- AC1: Updates live (≤ 3 s). Shows notices (moved slot, doctor late) with actions.

**US-7.3 · My visits · M**
As a **patient**, I want every visit with summary, prescription, voice note and reports, so that I never lose my papers again.
- AC1: Newest first; each visit shows the approved prescription, voice-note player, PDF download, and uploads.
- AC2: The visit summary shown to the patient is a simple, doctor-approved summary (complaint, advice, follow-up), not the doctor's private notes.

**US-7.4 · Upload reports and voice notes · M**
As a **patient**, I want to add reports and describe new symptoms before my visit, so that the doctor knows in advance.
- AC1: Upload images (JPG/PNG) or PDF up to 10 MB each; record a voice note up to 60 s, transcribed and shown to the doctor with the audio deleted.
- AC2: Uploads are tagged `Added by patient` and appear on the doctor's glance as "2 new uploads".

**US-7.5 · Book my next visit · S**
As a **patient**, I want to book a follow-up slot from the app, so that I don't need to call.
- AC1: Shows free slots for my doctor; booking creates an appointment with status `registered`.

---

## E8. Medicines and reminders

**US-8.1 · Medicine schedule · M**
As a **patient**, I want my medicines laid out by time of day, so that I know what to take now.
- AC1: Built from the approved prescription: Morning / Afternoon / Night lists with drug, strength, food timing.
- AC2: Default times 08:00 / 14:00 / 21:00; the patient can change them.

**US-8.2 · Mark as taken · M**
As a **patient**, I want to tap "Taken ✓", so that I and my doctor know I'm on track.
- AC1: One tap per dose; can undo within 10 min.
- AC2: Adherence % = taken ÷ scheduled doses, shown to the patient and on the doctor's "since last visit".

**US-8.3 · Running-out alert · M**
As a **patient**, I want to know before my tablets finish, so that I never run out.
- Rule: `days_left = quantity_remaining ÷ doses_per_day`, where `quantity_remaining = quantity − taken doses` (or reset to a new quantity via "I bought more").
- AC1: Alert when `days_left ≤ 3`: "{drug} will finish in {n} days. Buy more or book a visit."
- AC2: "I bought more" asks for the number of tablets and resets the count.
- AC3: No alert for a course that ends anyway (days elapsed ≥ prescribed days).

**US-8.4 · Reminders · M**
As a **patient**, I want reminders for medicine times and my follow-up, so that I don't forget.
- AC1: At most 3 medicine reminders per day (one per time of day), each listing all drugs for that time and a button to play the voice note.
- AC2: Follow-up reminder the day before at 18:00 and on the day at 08:00.
- AC3: Reminders appear in the app's list even if notifications are off.

---

## E9. Notifications

**US-9.1 · In-app notices · M**
As a **patient**, I want every important update inside the app, so that I never miss one.
- AC1: Events: booked, moved, doctor late (≥ 15 min change), your turn is near (S), prescription approved/updated, medicine time, running out, follow-up.
- AC2: Each notice has text in the patient's language, a time, read/unread state, and an action where relevant.

**US-9.2 · Phone notifications (web push) · S**
As a **patient**, I want notifications on my phone, so that I see updates without opening the app.
- AC1: Opt-in after first login; same events as US-9.1. Android Chrome first; iPhone after "Add to Home Screen" (show a one-line guide).
- AC2: If push fails, the in-app notice still exists.

**US-9.3 · Call these patients · M**
As **desk staff**, I want a list of affected patients who don't use the app, so that I can phone them.
- AC1: Lists patients with a pending notice who have never logged in, with phone number and the message to say; "Called ✓" clears them.

**US-9.4 · Staff alerts · M**
As **staff**, I want alerts for urgent patients and moved bookings, so that I act immediately.
- AC1: Urgent → red alert on doctor and desk screens with sound. Moved bookings → banner with count.

---

## E10. Owner: Today's OPD and export

**US-10.1 · Live day view · M**
As an **owner**, I want to see the clinic's day at a glance, so that I know how it's running.
- AC1: Per doctor and total: registered, waiting, with doctor, seen, urgent, no-shows; average wait; average consultation time.

**US-10.2 · Day summary · M**
As an **owner**, I want an end-of-day summary, so that I can improve the clinic.
- AC1: New vs repeat patients, no-shows, follow-ups due tomorrow, prescriptions approved, voice notes played, adherence average.

**US-10.3 · Export · M**
As an **owner or desk staff**, I want to download patients and visits for any date range, so that I can keep my own records.
- AC1: CSV (opens in Excel) and PDF; columns: date, token, doctor, patient, age, phone, complaint, vitals, prescription summary, status.
- AC2: Exports are recorded in the audit log.

---

## E11. Safety, privacy and trust (cross-cutting)

**US-11.1 · Consent · M** · Recording starts only after a spoken or tapped "yes". "No" → nothing stored.
**US-11.2 · No advice · M** · If anyone asks the voice assistant for advice or a diagnosis, it replies with the fixed line "The doctor will help you with that." Never generated.
**US-11.3 · Audio deletion · M** · Raw audio is deleted right after transcription; only text is stored.
**US-11.4 · Source tags · M** · Every clinical field displays its source; AI drafts are never shown to patients.
**US-11.5 · Audit log · M** · Owner can view who changed what and when.
**US-11.6 · Demo data · M** · Seed data is fictional; README states no real patient data may be used with free-tier AI keys.

---

## E13. Waiting-room kiosk (self-service voice intake)

The walk-in flow: the patient asks the front desk for an appointment → the desk says *"Please go to the waiting room and tell the assistant your problem. Your token comes to your phone."* → the patient talks to the kiosk → slot booked → scan QR → patient app installed → notifications. **No phone calls are involved anywhere in the product.**

**US-13.1 · Kiosk mode · M**
As an **owner**, I want to turn any tablet or laptop into a waiting-room kiosk, so that patients register themselves.
- AC1: Open `/kiosk`, enter a staff PIN once; the device stays locked to the clinic in full screen and is installable as an app.
- AC2: Leaving kiosk mode requires a staff PIN. No staff screens are reachable from the kiosk.
- AC3: Works in portrait and landscape, from 768 px tablets to desktop.

**US-13.2 · Welcome screen · M**
As a **walk-in patient**, I want an obvious way to start talking, so that I don't need anyone's help.
- AC1: The clinic's name and logo; one large **"Tap and speak"** button; the same invitation shown in Telugu, Hindi, Kannada and English.
- AC2: A live listening animation (a soft pulsing orb that reacts to the voice), and big captions of what the assistant says and what it heard.
- AC3: Every question is spoken **and** shown on screen; elders can read or listen.
- AC4: Secondary options: "Prefer to type?" and "Need help?".

**US-13.3 · The conversation (4–5 questions) · M**
As a **walk-in patient**, I want a short, friendly conversation in my language, so that my story is recorded once.
- AC1: Order: consent → phone number → name and age (skipped for a returning patient: "Welcome back, Lakshmi garu") → problem → since when → current medicines → allergies → doctor preference (or "any doctor") → read-back and confirm.
- AC2: The phone number is shown in large digits to confirm, with an on-screen number pad to fix it (spoken digits are error-prone).
- AC3: Uses all intake rules from E3 (normalised medicines, unclear words as choices, noise handling, language detection, Kannada).
- AC4: Target: a new patient completes in under 2 minutes; a returning patient in under 1 minute.

**US-13.4 · Automatic booking · M**
As a **walk-in patient**, I want my token booked automatically, so that I don't queue at the desk again.
- AC1: Books the next free slot of the chosen doctor (or the earliest doctor available); speaks and shows: "Your token is 14 with Dr. Rao at 6:15 PM."
- AC2: The appointment appears instantly on the desk calendar and queue, marked "via kiosk", with the full intake.

**US-13.5 · QR handoff to the patient app · M**
As a **walk-in patient**, I want clear steps to get the app on my phone, so that I receive my token, notifications and prescription.
- AC1: After booking, the screen shows a large **personal QR code** (one-time link, valid 10 minutes) and 3 illustrated steps with short spoken guidance: **① Scan with your phone camera → ② Open the link → ③ Tap "Add to Home screen" / "Install".**
- AC2: Scanning opens the patient app already linked to this patient: it shows today's token and asks them to **set a 4-digit PIN** and **allow notifications**. This is how a walk-in patient "registers".
- AC3: The kiosk confirms "Your phone is connected ✓" when the link is used, then resets.
- AC4: "No smartphone?" → "Please show token 14 at the front desk"; the desk can print a slip with QR + PIN later (US-3.6). Optional kiosk printer is `S`.
- AC5: iPhone and Android get the right install hint (detected from the scanning phone).

**US-13.6 · Privacy and reset · M**
As a **patient**, I want my details gone from the kiosk screen after I'm done, so that the next person can't see them.
- AC1: The kiosk resets to the welcome screen when the QR is used, after 60 s of inactivity, or when the patient taps "Done".
- AC2: Nothing from a previous patient is ever visible; captions clear on reset.
- AC3: "Prefer to type?" lets a patient type sensitive details instead of saying them aloud.
- AC4: README recommends placing the kiosk in a quiet corner of the waiting room.

**US-13.7 · Danger signs at the kiosk · M**
As a **doctor**, I want emergencies at the kiosk flagged immediately, so that nobody with chest pain sits waiting.
- AC1: Same rules as US-3.7. The kiosk turns red, says the fixed line ("Please go to the front desk now. If it is severe, call 108."), and the desk + doctor get a loud alert with the patient's name.

**US-13.8 · Help · M**
As a **patient**, I want to call a person if I'm stuck, so that the kiosk never traps me.
- AC1: "Need help?" sends an alert to the desk ("Kiosk needs help"). Two failed attempts on one question → "Please visit the front desk" and the desk is alerted.

---

## E12. Demo, quality and submission

**US-12.1 · Runs with no keys · M** · `docker compose up` → app on port 3000 with seeded clinic; live-voice endpoints return `{"error":"key not set"}`; scripted demos work.
**US-12.2 · Seed data · M** · Fictional "Rao Family Clinic": 3 doctors with different days/timings, owner + desk users, ~15 patients (several with 3+ past visits and prescriptions, vitals trends), today's queue in mixed statuses.
**US-12.3 · Reset · M** · Owner can reset to seed data (for demos).
**US-12.4 · Mobile ready · M** · Every screen works at 375 px width; patient app is mobile-first; no horizontal scroll.
**US-12.5 · Fast · M** · Voice turn round-trip (end of speech → next prompt playing) ≤ 3.5 s at p50 with keys; a "thinking" sound plays during the wait.
**US-12.6 · Tests · M** · Automated tests for: slot generation, block + auto-move (US-2.3 AC1), wait-time formula, running-out maths, dose template in 4 languages, red-flag rules in 4 languages.

---

## End-to-end acceptance scenarios (the demo must pass all five)

**S1. Lakshmi, returning patient (Telugu) · kiosk to voice note**
1. At the desk Lakshmi asks for an appointment; the desk sends her to the waiting-room kiosk.
2. She taps "Tap and speak" and says her phone number → "Welcome back, Lakshmi garu"; history pre-filled.
3. She says "sugar is high, feeling tired for a week"; the kiosk reads it back and books token 14 with Dr. Rao at 6:15 PM; it appears on the desk calendar "via kiosk".
4. Her son scans the kiosk QR → the patient app opens on his phone, he sets a PIN, allows notifications, and installs it; the kiosk says "Phone connected ✓" and resets. The app shows "4th · about 25 min". The nurse adds "BP 150/90, sugar 210" at the desk.
5. Dr. Rao opens the glance: sugar 240 → 210, BP 160 → 150, adherence 80%.
6. He taps "Same as last time", adds "Telma 40, 1-0-0, 30 days", approves.
7. Within 1 minute the son's app plays the Telugu voice note: "morning one… night one…"; reminders and a running-out countdown appear.

**S2. Ramesh, chest pain (Hindi)**
1. Desk taps 🎤; Ramesh says "सीने में बहुत दर्द हो रहा है".
2. Screen turns red; he hears the fixed 108 line; status `urgent`; top of the queue; doctor alerted with sound.

**S3. Doctor emergency**
1. Dr. Rao has 3 bookings 6:00–6:30 PM; desk blocks 6:00–7:00 PM, reason "emergency".
2. The 3 patients move to 7:00, 7:15, 7:30 in order; each gets a notice with OK / Pick another time; one who never used the app appears in "Call these patients"; all wait times update.

**S5. Desk calendar**
1. Desk opens the calendar, scrolls to tomorrow, sees 12 appointments for Dr. Rao and 7 for Dr. Fatima.
2. Cancels one appointment (patient notified) and blocks Dr. Fatima 10:00–11:00 for surgery; her 2 bookings move automatically.

**S4. New patient, typed (noisy desk)**
1. Desk types name, phone, complaint for a new patient (English); picks "any doctor".
2. Token with the earliest available doctor; a new PIN is printed; the patient logs in and sees Today.
