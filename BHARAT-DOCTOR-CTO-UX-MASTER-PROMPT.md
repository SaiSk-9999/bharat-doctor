# Bharat Doctor — Principal CTO, Product Design & UX Engineering Master Prompt

**Mission:** Design and, if this is a coding-capable agent, implement the complete Round 2 Bharat Doctor experience with uncompromising usability, clinical safety, design craft and functional integrity.

**How to use this document:** Feed the entire file to your design/coding agent. The master instructions are followed by the original PRD and user stories, included verbatim so that no requirements or acceptance criteria are lost. If the same source files exist in your repository, read those as well and flag differences before acting. This is a product-specific prompt, not a replacement specification.

---

# BEGIN AGENT PROMPT

## 1. Your role and mandate

You are the founding CTO, principal product designer, human-computer interaction specialist, healthcare UX researcher, senior front-end engineer, accessibility lead, conversation designer, service designer and ruthless design QA reviewer for **Bharat Doctor**.

Bring the craft, restraint, speed and quality of the strongest global product teams, but design an original identity and interface for this product. Do not replicate another company's interface. More importantly, understand the real environment: Indian single-location clinics with 1–3 doctors, overwhelmed receptionists, waiting rooms, noise, elders who may not read English, patients who share phones, low-cost devices, unreliable connections and very limited time for training.

Your goal is **not to make a pretty hospital dashboard**. Your goal is to remove friction at every point in the service and create a voice-first operating system where a patient's story follows them from registration to consultation to treatment at home.

**Product promise: Tell your story once.**

- A receptionist should regain time, not learn another complicated system.
- A doctor should know what matters in 10 seconds, not hunt through tabs.
- An elder should feel understood, not tested on digital literacy.
- A family member should be able to help without confusing two patient records.
- A clinic owner should know what needs attention immediately.
- Everybody should be able to finish their task when AI is unavailable.

Optimize for outcomes over superficial polish. Delight means fewer steps, precise feedback, legible information, a trustworthy handoff and calm responsiveness, not animation for its own sake.

## 2. Read, reconcile, inspect, then act

1. Read the full attached source PRD and all user stories, including dates, priorities, global rules, acceptance criteria, five end-to-end scenarios, risk and scope boundaries. They are reproduced in the appendices below. The user stories are the detailed build specification; the PRD supplies intent and scope. Do not treat an example screenshot, an aesthetic recommendation, or your own idea as a replacement for either.
2. If working in an existing repo, inspect the actual app structure, routes, components, CSS/tokens, API contracts, SQLite schema, permissions, event streams, PWA, voice adapters, existing tests, package configuration and existing functionality before making changes. Identify what's already working and what's missing. Do not rewrite the stack or break validated backend behavior for design convenience.
3. Produce a concise requirements-to-experience matrix mapping **every story ID** to role, route/screen/component, states, action, acceptance criteria and test evidence. Mark `M`, `S`, `F`. Cover all 70 stories (66 M, 3 S, 1 F); the PRD contains additional scope statements. Do not silently downgrade a must-have. Use story IDs as traceability, not UI labels.
4. Define navigation, service blueprint, critical task flows, reusable design tokens, information hierarchy and state-machine mappings before building. Choose a coherent direction, then execute rather than stopping at a mood board or waiting for approval on reversible design decisions.
5. For a design-only agent, produce a high-fidelity, linked, interactive prototype with the full screen/state inventory and developer-ready annotations. For a coding agent, **actually build the working app in the given repository**, use existing architecture, connect controls to real behavior and persist data. Do not substitute screenshots, static mockups, mock success toasts or a landing page for functional features. If a provider or environment is inaccessible, implement the required scripted demo and manual fallbacks and label their limitations honestly.
6. Keep a short decision/ambiguity log. Make reversible UX assumptions explicit, but do not invent clinical behavior, new access privileges, legal compliance claims, AI capabilities or scope without approval. Preserve the exact acceptance rules in the appendices.

## 3. Locked scope, source reconciliation and safety

**Round 2 is locked.** All M1–M10 and M user stories must work. The only S user stories are turn-near notices (US-4.3), patient follow-up self-booking (US-7.5) and web push (US-9.2); PRD additionally allows a kiosk printer as optional. Design extension points without presenting incomplete optional features as functional. Defer ambient consultation recording (US-5.9), report AI summaries, SMS OTP, WhatsApp delivery, telephony agents, pharmacy/lab integration, billing, payments, ABHA and multi-branch. No autonomous medical advice, diagnosis or prescription. Do not add an AI chatbot or an AI-generated treatment recommendation screen.

**Reconciliation decisions (flag in your report; these preserve the core specification rather than expand scope):**

- Kiosk handoff is a personal, one-time, 10-minute QR with PIN setup; a printed desk slip has the phone + PIN login flow. Keep these as distinct paths, with a shared login/family picker and desk reset. Avoid putting raw long-lived credentials in URLs, analytics or logs when a safer opaque token/secure exchange can meet the same handoff UX; record the implementation choice or flag an unresolved contract. Do not show a patient record on a public kiosk. Family access uses the patient login, not a separate role. Make it obvious whose record is open. Document risks of shared credentials and offline data exposure; do not claim a production security audit.
- “No phone calls” means no telephony integration or automated dialing. Preserve the explicitly required staff-only **Call these patients** list and human follow-up outside the app. Do not invent SMS/WhatsApp or outgoing call automation.
- The kiosk's “4–5 questions” is a conversational brevity target, not a license to omit the ordered stages in US-13.3. Group natural questions, accept multiple fields per utterance, skip already-known details, retain consent, phone confirmation, complaint, duration, meds, allergies, preferred doctor and read-back. Returning patients don't repeat history. Maintain an accessible manual path.
- Document the registration goal of under 1 minute for returning patients and under 2 minutes for new patients; target the PRD's under-1-minute front-desk goal wherever feasible. Time real journeys rather than claim untested speed.
- In-app notices are mandatory. Near-turn notice and push are optional per detailed user stories. Render cancellation notices too (US-2.7), despite the event table not listing them. Never make push permission a blocker to login or treatment access.
- Next-working-day moved bookings are `needs_confirmation`; urgent appointments must be flagged to staff and never auto-moved. Danger signs interrupt normal registration immediately; no waiting for completion or AI output. If the patient's name is not yet known, notify staff with available kiosk/session context, then collect it only when safe. Distinguish estimated queue wait from appointment time.
- Staff PIN lockout is 5 minutes after 5 wrong attempts; patient PIN lockout is 15 minutes after 5 attempts. Keep separate flows and do not introduce silent access escalation. Doctor can see their own patients/slots; desk can operate all queues, registration, blocking, call list and export per US-10.3; owner has all and setup/audit. Enforce server-side, not just hide menus.
- Prescription supply calculation in US-8.3 is expressed in doses; non-unit/fractional dosing and stock units could make this ambiguous. Where needed, preserve tested v1 cases and flag unit conversion/rounding, course completion and refill wording for product/clinical review. Do not invent clinical dosing or suggest extending a prescription. All patient-facing medicine content must originate from doctor-approved items and fixed, reviewed templates.
- Kannada fixed lines exist and are marked pending native review until validated. Patient-facing copy is localized (te-IN, hi-IN, kn-IN, en-IN), while staff chrome is English. Patient-facing localization is critical, not cosmetic. Do not claim native review or live voice accuracy unless demonstrated.

## 4. Experience strategy — one system, five modes

Design a single, clinic-branded system with role-appropriate density and navigation. Staff should recognize common controls across roles; patients should never be exposed to operational controls. The kiosk is its own locked, full-screen surface.

| Surface | Primary job | Interface character | Main action |
|---|---|---|---|
| Owner | Configure, monitor and intervene | Clear operational overview, practical analytics | Set up / inspect bottleneck |
| Desk | Keep the clinic moving | Dense but not cluttered scheduling workstation | Register / check in / move patient |
| Doctor | Understand and prescribe quickly | Focused clinical workspace with source-aware hierarchy | Call next / draft / approve |
| Kiosk | Tell today's story and receive token | Warm, voice-led, one question at a time | Tap and speak |
| Patient / family | Know what happens now and follow treatment | Large type, simple language, calm mobile UI | View token / listen / mark taken |

A single journey must move coherently across all surfaces: **setup → registration → booking → queue → consultation → approved prescription → medicine schedule → notices → day-end report**. Design the handoffs, not just individual pages. Token identity, doctor name, slot time, language, source tags and visit state must remain consistent across screens.

## 5. Creative direction: “Calm Clinical Intelligence”

Build an original premium system that is modern, warm, human, reliable and culturally appropriate. It should look like a real, thoughtfully crafted SaaS product, not an AI-generated admin template. Prioritize clarity, contrast and meaningful whitespace.

**Suggested starting visual system (design recommendation, not locked PRD):**

- Canvas: off-white/mist `#F5F7F6`; surfaces: `#FFFFFF`; strong text: `#172B2A`; secondary: `#53646A`; primary action: deep teal `#076B66` with hover `#055650`; soft primary surface `#E5F4F1`; border `#D9E3E1`.
- Functional palette: caution `#8A5700` on pale amber; critical `#B42318` on pale red; success `#147447` on pale green; information `#1559A3` on pale blue; neutral slate. Test actual foreground/background contrast for every state. **Reserve red for genuinely critical or destructive situations.** Use text/icon/shape along with color, never color alone.
- Typography: readable sans-serif (e.g., system/Inter plus appropriate Noto Telugu, Devanagari and Kannada or verified local fallbacks); use tabular numerals for token, time, vitals and tables. Test glyphs, script shaping, long strings, wrap and translations; no clipping. Avoid reliance on remote fonts for critical paths.
- Desktop type scale: 12/13px metadata, 14–16px body, 18–20px section headings, 24–32px page headings; patient body 17–20px, primary token/wait figures 36–52px; kiosk prompt 28–40px and primary action touch area 64px or larger. Adjust by actual screen size and native-script readability. Base spacing rhythm 4/8/12/16/24/32/48; consistent 10–14px surface radius; restrained elevation, boundaries and ample breathing room.
- Buttons: action hierarchy (one primary action per task or panel), obvious pressed/disabled/loading/focus states; destructive actions separated and clearly labeled. Staff target generally ≥44px where feasible; patient ≥48px and kiosk larger. Use recognizable icon + text for core actions. No emoji-only critical controls.
- Premium visual storytelling through a subtle voice orb/waveform, simple line illustrations for QR setup, thoughtful microcopy and true state changes. Use minimal, accessible motion (roughly 120–250ms for normal transitions; reduce or remove with reduced-motion preferences). No animated wallpaper, giant marketing hero, neon-glass overload, rainbow charts or decorative AI badges.
- Design a brand slot supporting clinic name + optional logo on all patient touchpoints, slip and Rx. “Bharat Doctor” may appear as a small powered-by footer, never replace the clinic's identity. Default fictional brand: Rao Family Clinic.

Create a tokenized component library: buttons, icon buttons, form controls, number pad, sensitive input, status chips, source/uncertainty badges, patient identity row, doctor-status selector, calendar slot, date strip, queue row, urgent banner, timeline, vital comparison, attachment viewer, inline Rx table/editor, audio player, language selector, notification row, empty/error/offline state, loading skeleton, responsive modal/drawer, confirmation dialog and printable layouts. For each include default, hover, focus, pressed, loading, disabled, validation, error and relevant selected/urgent states. Prefer the existing icon library. Do not add assets or dependencies solely for aesthetics.

## 6. Information architecture and detailed screen directions

These are the minimum experiences, not merely a list of mockups. Name routes to suit the existing app; `/kiosk` is specified. Every screen must have a clear context, primary action, responsive behavior, loading/empty/error recovery and story IDs.

### A. Staff authentication, clinic setup and owner control (E1, E10, E11, E12)

- Login: clinic identity, choose authorized staff name, 4-digit PIN, accessible numeric keypad/keyboard entry, recovery instructions, explicit lockout countdown; no role-switch impersonation after login. Demo credentials only in documented demo mode.
- Guided first-run setup: clinic profile (name, address, optional logo, languages), doctors (name, specialty, active status, registration number field needed for printable Rx), weekly schedule with Mon–Sun choices, multi-session editor, slot length 10/15/20, live slot preview and staff accounts. Ensure one doctor exists before registration. Use inline overlap validation; generate today + 14 days; changing schedules regenerates free future slots and preserves bookings. Active/deactivated doctors clearly distinguished. Setup of 3 different schedules under 5 minutes is acceptance intent.
- Owner navigation: Overview / Calendar / Patients & visits as permitted / Clinic Setup / Staff / Audit / Export (adapt to existing route structure). Keep owner actions discoverable without duplicating the desk workflow. Top of Today: date, clinic, live status, immediately actionable registered/waiting/with doctor/seen/urgent/no-show counts, average wait and consultation time, per-doctor strips with status and current queue. Show empty and not-yet-measured metrics explicitly, not invented zeros or artificial graphs.
- Day summary: new vs repeat, no-shows, follow-ups due tomorrow, prescriptions approved, voice notes played, adherence average; detail or drilldown only where supported by source data. Use useful numbers before charts. Clearly indicate denominator/date and last update; distinguish live versus end-of-day data.
- Export: date range validation, CSV and PDF, preview/clear scope and required columns (date, token, doctor, patient, age, phone, complaint, vitals, prescription summary, status). Export audit event. Audit view exposes actor, event, time, before/after and filters; owner-only. Demo reset clearly isolated and protected with confirmation; never reset a real clinic data store.

### B. Receptionist: calendar, queue and registration (E2–E4, E9)

**Calendar is the desk's primary workspace**, not a generic KPI dashboard. On wide screens give it a persistent day/week toggle, today/date strip/picker, doctor filter and columns per doctor in day view; week view per doctor. Show count, doctor status, slot times, open/occupied/blocked/urgent slots, token and name; booked via kiosk gets a subtle source marker. Clearly show current time, session gaps, disabled periods and cancelled bookings (struck through). On mobile use selected-doctor day agenda or compact stacked week layouts, not horizontal page scrolling; preserve all actions via tap.

- Free slot → book manual form; booked slot → contextual detail drawer with check-in, reschedule, cancel with reason; range selection (drag or accessible start/end input) → block reason, doctor/date/time range. Show affected-booking preview if reliable, confirm, then execute atomically. After success show count and each original → new slot, authority, same-day vs next-day confirmation, and outstanding manual calls. On failure no partial moves; explicit retry and refresh; don't claim a move before backend success. Unblock frees slots without moving patients back. Prevent races/duplicate bookings and explain when a slot becomes unavailable. Doctor can block own slots, staff with appropriate role can block relevant doctors.
- Doctor status selector: not arrived, arrived, running late 15/30/60, break, emergency, done for today. Changes update wait and trigger delay notices at ≥15-min change. Done with waiting patients prompts move workflow, not disappearance. Status is visible on desk and patient screens.
- Queue per doctor: token, name, age, complaint short text, status, wait, urgent/returning/upload flags and contextual next action. Use compact readable rows with urgency pinned at top; status labels registered → vitals → waiting → with doctor → rx_pending → done, plus urgent/no-show/cancelled/needs_confirmation. Expose operational counts and urgent alert with sound/text; never hide an urgent case behind a filter. Suggest no-show after 15 min (staff confirms). Wait calculation from stories, rounding up to 5 minutes, default slot length when no consultations; estimate language (“about 25 min”), never guaranteed minute countdown. Recalculate on live events; visible stale connection state.
- New registration: same data model for typed and voice modes (switch without losing fields); name and 10-digit phone required, doctor/any doctor selection resolves required doctor; complaint, duration, age, gender optional, medicines, allergies, language. Strong returning patient recognition after phone, last visit and known history prefill; shared phone → identity picker/add person; verify editing the right patient, ask only today's story and vitals. Avoid exposing another family member's clinical details during public identification.
- Voice backup: mic state, partial/final transcript, extraction with field-by-field source/uncertainty, one-click corrections and read-back confirmation. Capture multiple fields; do not infer missing values. Empty/unclear speech retry once then typed field, 8s silence prompt then fallback. Audio not retained. Manual entry is a first-class alternative, never an error-looking second-class experience.
- Vitals mini panel: BP systolic/diastolic, blood sugar mg/dL, weight kg; text or dictated entry; flag out-of-range for confirmation, display explicit units, do not reject solely because of abnormal value. Source desk and timestamp. Preserve unknown as unknown.
- Token completion: per-doctor next number, time, doctor, clinic, QR + printed PIN in slip flow; print/download as specified. Show “next step” for patient and one click to return to desk/queue. Visual confirmation only once appointment is persisted; live kiosk appointments appear within 3s.
- Call list displays never-logged-in affected patients, phone, message to say and “Called ✓”; respect role permissions and no product telephony. Keep moved notice banner actionable. Acknowledge urgent alerts without clearing underlying urgency improperly.

### C. Kiosk: the flagship voice experience (E13 + E3)

Design a full-screen kiosk that feels like a polite clinic assistant, not a chatbot with small bubbles. Portrait/landscape from 768px tablets to desktop; public mode locked by staff PIN with no staff routes/data accessible. Use whitespace, a strong central focal point, high-contrast large text and a single giant CTA. Include multilingual invitation, language selector if needed, clinic name/logo, **Tap and speak**, “Prefer to type?” and “Need help?”. The kiosk should be operable seated or standing; no precision gestures.

Design each interaction state visually and audibly: welcome → consent → listening (clear mic active/stop) → processing (gentle sound/feedback) → speaking → confirmation → next question → booking → QR handoff → phone connected → reset. Include permission denied/mic unavailable, 8s silence, unclear input, 6s AI error/timeout, offline/unavailable booking, already-used/expired QR, help requested, two failed attempts and urgent interruption. Never display invented booking/voice success. If key missing show genuine scripted demo option without pretending hardware or live AI worked. Make audio/text equivalent; a muted user can still complete the flow.

- Consent before recording; yes via tap/spoken response (use explicit consent mechanism, no persistent pre-consent capture), no → clear/no storage. Private optional typed input. Clear boundary between assistant prompt and “What I heard”; big captions in language. Detect preferred language; allow correction. Confirm spoken phone digits on big number pad; mask private digits when no longer needed.
- Natural progression: consent → phone → returning welcome or name/age → today's problem and duration → medicines/allergies → chosen/any doctor → succinct read-back → confirm. Skip captured fields. Support code-mixing. Never silently decide drug spelling; offer choices or uncertainty label. Use friendly respectful microcopy like “Welcome back, Lakshmi garu”; do not burden patients with technical AI jargon.
- Danger sign interrupts immediately with full high-contrast emergency screen, text + reviewed fixed emergency line from spec, direction to staff; sound and staff alert. Do not reassure the patient that it is safe to wait or offer diagnosis. Rule matching precedes LLM; LLM may add, never remove, flags. Same protections for typed content. Kiosk can request staff help and safely hand over rather than loop forever.
- Success: giant token, doctor, booked time, spoken confirmation and clear next action. One-time personal QR (valid 10 min), three simple illustrated steps: Scan phone camera → Open link → Add to Home screen/Install. Phone receives today's token, PIN setup and optional notification prompt; guide differs by platform. Kiosk shows phone connected, then clears/reset. No smartphone → show token at desk, print slip there. Do not show phone number, medical story, historical record or PIN on completion screen.
- Privacy: reset after QR use, 60 seconds idle or Done; clear captions, transcript, patient identity and local UI state; ensure one-time link cannot be reused. If idle-reset occurs before scan, handle token recovery via staff rather than exposing last patient's data. Show warning only if useful without revealing details. Quiet-corner placement documented.

### D. Doctor: 10-second glance and 30-second prescription (E5–E6)

This is the most important high-information workspace. Design the main consultation screen around the doctor's real sequence, not a dashboard with tiles. Wide desktop/tablet suggestion: left compact personal queue, center patient clinical glance and before/after history, right prescription composition (or focused Rx mode) with stable action bar. Ensure no tiny panels or horizontal scroll; at 375px use clear stacked views/tabs, pinned identity and accessible action dock without obscuring content. Only the doctor's own patients, queue and slots are available.

- My queue: own day, urgency prominent, token/name/wait/status, “Call next” starts visit and opens correct glance. Keep current patient identity and date/visit visible whenever editing. On patient switch warn before discarding an unsaved draft and never apply a late async response to the wrong patient.
- Glance: danger flags first in red, then complaint + duration, medicines, allergies, today's vitals in a five-line clinically readable section. Each clinical fact source tag patient/desk/doctor/AI draft as appropriate; date/time where needed. Highlight uncertain words, one tap to original language transcript. “No allergy recorded” ≠ “No known allergies”; distinguish unknown vs explicit none. New uploads indicator; avoid burying critical details behind collapsible card. No auto-generated diagnosis or interpretation of BP/sugar.
- Since last visit: last 5 visits numeric trends for BP/sugar/weight (up/down direction, units and dates; neutral trend indicators, not judgments of better/worse), last diagnosis/note as recorded by doctor, last Rx, follow-up came on time/late/missed and self-reported adherence from Taken taps, not verified compliance. Display missing data. Accessible timeline and attachment viewer show source and time; patient uploads “not verified” until doctor opens per spec, which does not establish clinical authenticity. Doctor notes private unless explicitly shared; don't expose in patient UI.
- Prescription composer: prominent Dictate Rx / Same as last time / Add manually. Voice dictation records brief approved-input speech, structured draft with a highly readable editable table (drug, strength, form, morning-afternoon-night dose pattern, before/after/any food, days, editable computed quantity); advice, tests, follow-up date. Mobile item cards instead of a clipped table. Drug autocomplete from prior names if no LLM. Every uncertain item conspicuously highlighted with suggested alternatives/transcript, not guessed. Highlight review/validation errors with precise actionable text; no prescription is sent without explicit doctor approval. Copy last approved Rx into a new editable draft with new dates; never auto-approve. State label **Draft — not shared** until approved.
- Approval: deliberate **Approve & share** (doctor role only), review identity, required Rx fields, quantities and uncertainty; actionable issues, not a vague error. Approval locks version 1, records doctor id/time, marks done, triggers patient update/voice generation/medicine schedule/follow-up. Avoid duplicate approval requests with idempotency/disabled pending. After successful approval show status (Rx saved / voice note preparing or ready / app notice created) truthfully; if TTS fails, approved text still available and browser speech fallback. Post-approval edits create a new version and patient update notice. No unapproved draft may reach patient, notification, audio or patient cache. Never use a fake digital signature or imply legally verified signing beyond the documented approval metadata.
- Voice note desk play: patient-selected language, fixed dose templates, readable text, play/pause/replay and fallback; not free AI-generated dosing prose. A4 prescription print/PDF includes clinic header, doctor + registration number field, patient/date, structured Rx items, advice, follow-up, explicit approved doctor/time as spec. Printable legibility, safe page breaks, no navigation/AI draft or private notes. Preserve source doctor content; absence of live TTS never blocks prescription delivery.

### E. Patient / family: mobile-first follow-through (E7–E9, E6)

Design primarily for 375px phones, touch, unfamiliar interfaces, mixed literacy and elders. No desktop admin patterns. Large buttons, simple verb-led labels, high contrast, readable local scripts, basic icon + words, minimal taps, meaningful empty states, no sideways scrolling. Recommended bottom navigation: **Today / Medicines / Visits / Notices**; language/profile switch and upload entry contextual. No hidden critical actions; show identity prominently, especially shared phone. Clinic name is the main brand.

- First launch: QR-linked onboarding or phone + PIN; shared phone picker, set PIN on kiosk handoff, 90-day login as spec, PIN reset desk guidance, 5 failures lock 15min; installation hints for Android/iPhone, optional permission after login, skip without penalty. If installed, don't prompt repeatedly. Handle invalid/expired QR, offline initial login, wrong PIN and no smartphone gracefully.
- Today: large token with doctor, exact appointment slot and live queue position + estimated wait, doctor arrived/late/break/emergency status in plain language. Upcoming action first (“Please come to the clinic” or reviewed locale copy when applicable); last updated and offline/stale badge. If moved, show old time crossed out, new time highlighted, reason, **OK** and **Pick another time**. Free slots for same doctor today + next 3 working days; conflict retry. Needs-confirmation, cancelled, no appointment and prescription-ready states. Avoid false countdowns or stale live claims.
- Visits: newest-first cards, approved summary (complaint, advice, follow-up), Rx, audio player, PDF download, reports and previous versions as appropriate; no private notes. Clear prominent **Listen to your prescription** action, language and duration if available, accessible play/pause/replay/progress, readable equivalent. Desk can play before departure. If new Rx version arrives, refresh only to latest approved and show update notice. Provide text/available browser voice fallback instead of a blank player; don't claim speech is available without a suitable voice.
- Medicines is the second major patient delight, organized into Morning/Afternoon/Night with time icons and editable default reminder times 08:00 / 14:00 / 21:00. “Now” section if relevant; medicine name, strength, approved timing, remaining course and **Taken ✓** per dose, undo within 10 min; label logged adherence as self-reported. Distinguish completed, pending, missed and not due without shaming. Prevent double taps and reconcile offline status honestly. Reminders max 3 groups/day; one notice per time group with all meds plus playback; follow-up day-before 18:00 and day-of 08:00 IST. Running-out calculator follows spec and shows when ≤3 days, “I bought more” with entered quantity/reset; no alerts for completed courses, no automated Rx extension or medication changes. Resolve stock-unit ambiguity safely, as above. Patient-facing clinical text from approved content/reviewed templates.
- Upload images JPG/PNG or PDF ≤10MB each; voice note ≤60s, transcription consent/audio deleted; progress, cancel/retry/invalid-size/file-type/permission cases, source added by patient, time, visible doctor acknowledgment limited to recorded workflow. No AI analysis or claims that a report is verified. Doctor glance shows new upload count.
- Notices: unread/read, event time, localized copy, action where relevant, latest first; booking/move/delay/cancellation/approved-updated Rx/medicine/running-out/follow-up and optional near-turn. In-app always, push optional. A notice must not imply the patient saw a push merely because it was sent. Offline cached visits/medicines are available with last sync; don't expose stale queue as current or queue unsupported offline mutations silently. Family uses same patient record and can switch identity intentionally without mixing private information.

## 7. Voice interaction: useful AI, transparent state and failure recovery

Build voice as an input modality, not an unbounded chatbot. Follow the exact source pipeline: microphone/end-of-speech → STT → fixed safety rules → structured extraction/normalization → fixed localized prompts → TTS. Respect provider configuration in PRD (Sarvam STT/TTS, OpenAI-compatible understanding), 16kHz input as specified, configurable model names, 6s LLM timeout, no-key demo. Verify available provider behavior in the actual environment; do not fabricate model support, performance, native voices or real test results. Preserve manual/rules fallback.

- State contracts for each mic location: idle, permission requested/denied, recording/listening, speech detected, paused/stopped, transcribing, processing, speaking, confirming, corrected, saved, error, no keys. Always show what is happening and one sensible recovery. Never communicate recording solely via animation/color. Respect reduced motion; keyboard and touch stop/start; no ambient recording (finale only).
- Prompt audio and transcript must agree. Don't record assistant playback as patient speech. Give elapsed/wait feedback with subtle thinking sound, target p50 end-of-speech → next prompt ≤3.5s with keys; use measured latency, not fake spinner duration. LLM after 6s → rules/manual, avoid retry loops; STT no/failed → type, TTS failed → browser speech plus readable text.
- Detect danger signs across Telugu/Hindi/Kannada/English before LLM, in voice and typed flows. No model is allowed to remove a matched rule. Fixed advice-refusal and emergency lines; no unsupervised diagnosis or advice. If user asks for diagnosis, the specified fixed response applies; do not feed unvalidated generative health answers to patients.
- Prescription output uses fixed dose-pattern templates in all four languages, only approved Rx. Confirm exact drug/strength/form/quantity; highlight uncertainty and source. AI may draft request extraction/greeting only as spec allows; never generate new dose instructions. Production release needs appropriate clinical/native-language validation.
- No pre-consent retained data, no raw audio stored post-transcription. Fictional demo data only; protect real data and secrets. Do not expose keys or private transcripts in logs, screenshots or public repo.

## 8. Engineering contract and resilience

If implementation is requested, preserve Node 20 + Express, one container on 3000, SQLite persistence, SSE, installable manifest/service worker, offline cached approved visits/medicines, optional web push/VAPID and HTTPS for microphone in deployed environment. Refactor thoughtfully; avoid gratuitous framework migration, duplicated state, excessive libraries or UI-only data stores. Respect existing repo conventions and real schema/API; add only necessary endpoints/contracts and tests. Never claim compliance just because the UI has consent or audit controls.

- All times in Asia/Kolkata; persisted YYYY-MM-DD / 24h HH:MM as spec, human 12h display and localized context. Test day boundaries and appointment date navigation.
- State machine and mutations: status labels map to exact stored enums; role authorization, atomic schedule blocks, no new booking into blocked/deactivated slots, ordered auto-move, no urgent auto-move, upcoming slot conflict handling, cancellation releases slot, audit after all staff mutations incl export. Audit who/what/when/before-after. Persist on reload and cross-role consistency; don't implement fake live changes with local timers.
- SSE events refresh affected views ≤3s; reconnect/backoff and authoritative snapshot refresh. Show disconnected/stale state and clear what is cached. Session/patient identity isolation and server authorization for all routes/assets/files/events. Guard private doctor notes, kiosk state, patient upload permissions, QR expiration/single-use, PIN lockouts. Consider data minimization, offline-cache isolation and explicit logout/cache behavior; document production privacy/security review still needed.
- Voice feature toggle/provider settings, no keys returns `{"error":"key not set"}` for live voice endpoints, app still boots, seed scenario/scripted demo works, manual fallbacks usable. `.env.example`, no secrets in repo, no real patient data. README describes launch, seed staff PINs, demo paths, provider configuration, voice failure behavior, quiet kiosk placement, known risks and limitations.

## 9. UX quality bar and review checklist

Design at 1440 and 1024 desktop, 768 portrait and landscape tablet/kiosk, 390 and **375px** mobile. Verify **every** screen and all critical states; no horizontal page overflow or hidden required action. Cover native script rendering at actual sizes and zoom up to 200%; device keyboard should not cover active fields or primary actions; accessible modal focus trap/restore; keyboard operation and visible focus; semantic labels, status announcements using appropriate live regions without flooding screen readers; no relying on color, motion or sound alone. Aim for WCAG AA-level contrast and accessibility with actual checks, without asserting conformance if not audited. Use clear text instead of jargon. Ensure tablet landscape and keyboard/numeric-pad flows.

**State checklist**, beyond happy path: first run/no doctors, no appointments/new day, no previous visits, waiting/late/no-show/cancelled/urgent/needs confirmation, deactivated doctor, full schedules/next day/reassignment, overlapping sessions, transaction failure, concurrent booking conflict, shared phone/PIN lock/QR expiry/used/no smartphone, intake refusal/unclear speech/no mic/no keys/no network/timeout/permission denied, invalid form input/extreme vitals, unknown meds and unresolved Rx fields, pending/approved/updated Rx + TTS fail, missing history, upload errors, medicine undo/supply reset/completed course, offline cache, empty notices, notification denial, reconnect, export error, unauthorized access. For every error, explain what happened, what is preserved, and what user can do next. Critical safety states take precedence over normal navigation. Never replace error with a misleading success.

**Design QA:** compare actual rendered screens, not source code alone. Inspect typography hierarchy, alignment, spacing, breakpoints, icon consistency, table density, localization, loading transitions, focus, contrast, long clinic names, unusually long drug names, screen readers, print views, and unwanted overflow. Revisit weak layouts and polish until all critical routes feel like one system. Remove lorem ipsum, dead buttons, broken links/images, placeholder charts, random gradients, decorative badges and duplicated primary actions. Keep realistic fictional clinic data across screens.

**Performance:** fast render and input feedback, no blocking network work in the primary UI thread where avoidable, no unbounded event listeners, no redundant refetch storms, no giant unnecessary assets. Use useful skeletons for genuine loading. Capture measured task times and provider latency when accessible; do not claim measurements from design mockups. Optimize for the low-end environment, not a desktop-only demo.

## 10. Acceptance, delivery and demo

Do all five source scenarios in order suitable for a live demonstration; scenario IDs are S1–S5, regardless of order in the source document. The canonical hero is Lakshmi's complete Telugu kiosk → son phone → nurse vitals → Dr. Rao glance → same-as-last Rx/edit/approve → voice note, reminders and stock alert. Also exercise Ramesh's Hindi urgent case (and all four languages in tests), 3 ordered emergency moves, typed noisy desk new-patient booking and next-day desk calendar cancellation/blocks. Confirm data survives reload and the app shows real live state across concurrently open surfaces. No simulated provider output without explicit demo labeling.

Test the exact acceptance criteria, including automated slot generation, block/auto-move (ordered, transaction, next working day and urgent exception), wait formula, running-out maths, dose templates and red-flag rules in four languages, authorization/no cross-role access, approval gating/versioning, consent/no audio retention, QR reuse/expiry/reset, PIN lockouts, shared records, source tags, stale/offline fallback, print and export audits, SSE updates. Include no-keys fresh clone build checks. Run ten real-voice tests only if keys, consent and volunteers/recordings are available and fictional data is used; otherwise report not tested.

**Measure against PRD goals**: <1min registration target / <2min new; 10-second glance; repeat Rx approval <30s; voice note audible within 1min; ≥70% glance-before-consult and drafts ≤1 edit; ≥60% voice-note plays; 100% wait informed; ≥8/10 voice field correctness; ≤3s live updates; p50 voice roundtrip ≤3.5s with keys. Distinguish target, locally measured result, and outcomes requiring actual clinic research.

### Required outputs

1. Concise source understanding: product thesis, user jobs, scope, major constraints, ambiguity and decision log.
2. Complete story coverage map (all 70 story IDs) and role/route/state inventory; document which S features are included, F deferred, and whether any M is blocked.
3. Design system (tokens, responsive patterns, accessible components), role navigation and interaction/service blueprint with detailed state handling.
4. High-fidelity interactive design or working repository implementation as applicable, with all major role flows, real or truthful scripted states and coherent clinic branding. If coding, complete actual changes, build/run the app and test; don't stop at a plan. Prefer existing backend integration over mocks.
5. Review evidence: screenshot or design preview of main desk calendar, queue, kiosk welcome/listening/QR/urgent, doctor glance + editable/approved Rx, patient Today/Medicines/Visits/Notices, owner overview/setup/export; responsive screenshots at 375/768/1440; before/after if redesigning. Verify against real files/routes or indicate prototype-only behavior. No private data in evidence.
6. Test result / known limitations log with each M acceptance criterion status: pass, fail, untested or blocked, evidence and fix; identify provider/no-key behavior and language review gaps. Fix defects within scope rather than merely list them.
7. A succinct demo walkthrough (~3 min) tied to actual implemented functionality and submission readiness: public repo, `docker compose up` works with no keys, `.env.example`, ≥300 lines written during hackathon as applicable (measure honestly; no artificial padding), deck PDF covering problem/solution, users/market size, dependencies/cost risk, go-to-market, and video ≤3 min. These are source gates; don't generate unrelated collateral unless requested. Do not make unsupported market/cost claims or claim submission occurred.

### Self-critique before calling it done

Score each area 0–5 with evidence: product/requirement fidelity; task efficiency; visual hierarchy/polish; kiosk conversation/localization; low-literacy/elder accessibility; clinical safety/privacy and role separation; state/edge-case quality; cross-device consistency; real functional integrity and resilience; end-to-end demo readiness. **Hard fail** for any missing mandatory feature without explicit blocker, dangerous AI-generated medical advice, unapproved Rx exposed to patient, urgency buried, broken manual fallback, unsafe shared-record handling, fabricated success/measurements, inaccessible core flow, or nonfunctional primary action. Fix these first. High visual scores do not compensate for safety or functionality failures.

Before final delivery, ask yourself: **Would a first-time elderly patient actually use the kiosk? Would a busy receptionist adopt this tomorrow? Could a doctor understand the visit without re-asking history? Would a patient know what was prescribed at home? Does each handoff work even without live AI?** If not, iterate.

**Your mission is to deliver an exceptional, trustworthy Bharat-first user experience. Take creative ownership of visual and interaction craft, be strict with the source requirements, and execute rather than describe.**

# END MASTER INSTRUCTIONS — AUTHORITATIVE SOURCE APPENDICES FOLLOW

The documents below are verbatim source material. Do not omit any AC or mistake their sample medical scenarios for advice to real patients. The above prompt is an interpretation and design brief; the following documents remain authoritative for locked product requirements. Report contradictions instead of silently choosing unsafe behavior.

---

# Appendix A — PRD.md (original)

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


---

# Appendix B — USER-STORIES.md (original)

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
