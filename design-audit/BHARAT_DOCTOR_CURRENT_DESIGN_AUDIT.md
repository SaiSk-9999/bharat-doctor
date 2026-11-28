# Bharat Doctor 2.0: current design audit

**Date:** 28 Nov 2026 · **Build:** commit `f596644` (main) · **Scope:** inspect, capture and document only. No product code or screen was changed.

| Companion file | What it holds |
|---|---|
| [`BHARAT_DOCTOR_DESIGN_TOKENS.json`](BHARAT_DOCTOR_DESIGN_TOKENS.json) | Every real token, with non-centralised values flagged |
| [`BHARAT_DOCTOR_UI_UPLIFT_OPPORTUNITIES.md`](BHARAT_DOCTOR_UI_UPLIFT_OPPORTUNITIES.md) | Prioritised improvements |
| [`BHARAT_DOCTOR_DESIGN_SYSTEM_SUMMARY.md`](BHARAT_DOCTOR_DESIGN_SYSTEM_SUMMARY.md) | Brief for an independent brand designer |
| [`screenshots/README.md`](screenshots/README.md) | 94 screenshots, indexed |

**Method and limits (read first)**
- **Who:** one reviewer doing a heuristic review of the running app, screenshots, CSS and JS. **No usability testing was done for this audit**, and no figures here come from user research.
- **Data:** all screens use the fictional seed (Rao Family Clinic, fictional patients and numbers) on isolated temporary databases.
- **Voice:** voice states were driven with Chrome's fake microphone, which is a tone, not speech. Live-mic behaviour is covered by `uat/pilot-validation-checklist.md` §A and is still not run.
- **Contrast:** ratios were computed with the WCAG 2.x relative-luminance formula from the hex values in the CSS.
- **Scores:** 1–10, where 5 means "works, with clear problems", 7 means "good, minor problems" and 9+ means "hard to improve". Each score cites its evidence.

---

## 1. Summary

Bharat Doctor already has a calm, coherent clinical look: teal primary, soft neutral surfaces, Inter plus the Noto Indic fonts, and source-tagged clinical data. Its safety UX is the strongest part of the design. Drafts are labelled "Draft · Not shared", unclear dictation is highlighted, voice approval of a prescription is refused, recording needs a consent tick, and every voice change shows a preview first.

The weaknesses are a thin brand, an under-enforced design system, low-contrast tertiary text, and one broken output surface:

1. **The printed prescription is unstyled (defect).** [`src/routes/print.js:20`](../src/routes/print.js) links `/css/print.css`, which does not exist and never has in git history. The A4 prescription, token slip and OPD export print as raw HTML ([screenshot](screenshots/10-print/prescription-a4-1440.png)).
2. **Visible label defect.** "Save &amp;amp; generate draft" appears on the recording card ([`public/js/consult.js:358`](../public/js/consult.js), [screenshot](screenshots/06-doctor/rx-approved-voice-note-1440.png)). The `&amp;` entity sits inside a `${…}` string, so the `html` tag escapes it a second time.
3. **The product brand barely exists in the product.** The clinic's initials ("RF") are the mark on every working screen. "Bharat Doctor" appears only on the landing page, the staff sign-in footer and the command placeholder.
4. **Tokens exist but are bypassed.** Outside `:root` the CSS has 66 distinct hex literals, 33 font sizes and 23 radius values, and the JS has 243 inline `style="…"` attributes.
5. **Accessibility gaps.**
   - `--ink-3` text fails AA: 3.58:1 on white, 3.33:1 on canvas.
   - Input borders are 1.31:1.
   - The disabled mic is white on #8FB3AD at 2.28:1.
   - The patient app keeps `lang="en"` when it shows Telugu, Hindi or Kannada.

## 2. Scores

| Dimension | Score | Evidence |
|---|:-:|---|
| Clinical safety UX | **8** | Draft and approval states are explicit ([rx-draft-unsure](screenshots/06-doctor/rx-draft-unsure-1440.png), [approved v1](screenshots/06-doctor/rx-approved-voice-note-1440.png)), and voice approval is refused ([refused](screenshots/05-voice-command/refused-approval-1440.png); [`src/actions.js:222-226`](../src/actions.js)). The consent modal gates recording ([`consult.js:451-454`](../public/js/consult.js)), and the server validates before approval ([`src/rx.js:215-226`](../src/rx.js)). Deductions: "Approve & share" looks enabled while unsure or missing items exist, so issues only surface after the tap; the printout is unstyled; nothing on screen distinguishes simulated from live voice. |
| Voice-first interaction (kiosk) | **7** | Four orb states with icon, colour and a text label (`role="status"`, [`kiosk.js:136-144`](../public/js/kiosk.js)). "What I heard" caption, "Hear again", Pause listening, and tap-to-interrupt while speaking ([`kiosk.js:408`](../public/js/kiosk.js)). A step chip row shows progress. Deductions: typing is hidden on several steps ([`kiosk.js:146,150`](../public/js/kiosk.js), matching UAT friction BD-052); the backspace key is a tiny "←" ([keypad](screenshots/08-kiosk/talk-phone-keypad-768.png)); the keypad path skips the spoken read-back. |
| Voice-first interaction (staff) | **6** | Voice is a topbar pill ("Speak to Bharat Doctor… /"), plus "Speak a task" on OPD and Dictate in the Rx composer. The preview-then-confirm card is clear ([preview](screenshots/05-voice-command/preview-change-1440.png)). Deductions: voice is secondary in the visual hierarchy, and with no key the panel still says "Tap the mic and speak" beside "Voice key not set", while the topbar mic stays visible ([no-key](screenshots/11-fallback-no-keys/command-typing-only-1440.png)). |
| Visual consistency | **6** | One token set is shared by all four surfaces ([`base.css:3-39`](../public/css/base.css)), and components look alike across staff screens. Deductions: 66 hex literals, 33 font sizes, 23 radii and 243 inline styles; two pill spellings (99px and 999px); avatar colours differ between the staff list and the PIN screen ([`staff.js:78` vs `:84`](../public/js/staff.js)). |
| Information hierarchy (staff) | **6** | The consult glance is well ordered: problem, medicines, allergies, vitals, uploads, each with a source tag ([glance](screenshots/06-doctor/consult-glance-1440.png)). OPD lanes map to the patient journey. Deductions: OPD cards truncate doctor, time and complaint ("Dr Srinivas Rao · 6:0…", [OPD](screenshots/03-desk/opd-command-center-1440.png)); the owner dashboard shows 8 KPIs, then a doctor table, then 12 more tiles with equal weight ([owner](screenshots/07-owner/today-dashboard-1440.png)). |
| Patient app clarity | **7** | A big token hero, plain-language "Listen to your prescription" with "Read it" text, and medicine slots coloured by time of day ([today](screenshots/09-patient/today-token-375.png), [visits](screenshots/09-patient/visits-player-375.png)). Deductions: the "Ask" FAB covers "Print / PDF"; the header wraps "Priya Sharma · Switch" onto two lines at 375px; morning and afternoon slot text is 4.17 and 4.16:1. |
| Accessibility | **5** | Present: 70 `aria-label`s, 9 `aria-live`, dialog, alert and status roles, global reduced-motion ([`base.css:231-233`](../public/css/base.css)), `:focus-visible`, and the kiosk `lang` switching ([`kiosk.js:98`](../public/js/kiosk.js)). Missing or failing: ink-3 contrast, input-border contrast, the disabled mic at 2.28:1, no patient-app `lang` switching, and colour-only doctor identity in the calendar. Not tested: 200 % zoom and screen readers. |
| Multilingual presentation | **7** | The kiosk welcome shows the prompt in all four scripts at once ([welcome](screenshots/08-kiosk/welcome-768.png)). Language chips use native names, and the Telugu patient screens fit at 375px ([Telugu](screenshots/09-patient/visits-telugu-375.png)). Deductions: staff screens are English-only; staff.html loads Indic fonts at 400/600 only, but the CSS uses 700/800, so bold is synthesised; Kannada copy is marked pending native review. |
| Responsive behaviour | **6** | Staff gets a bottom nav under 1024px, the consult view goes to one column (fixed for 1024–1280 in the post-UAT pass), and kiosk sizes are fluid. Deductions: OPD at 375px is a very long single scroll ([OPD 375](screenshots/03-desk/opd-command-center-375.png)); breakpoints are literals and appended out of order. 200 % zoom and real devices are not checked (BD-110). |
| Brand expression | **4** | The palette is pleasant but generic "healthcare teal". The icon glyph ([`public/icons/icon.svg`](../public/icons/icon.svg)) is an abstract letterform that reads neither as "B" nor as "D". The manifest name is "My clinic". There is no wordmark, illustration or voice motif beyond the orb, and the product name is almost absent in use. |
| Output (print / PDF) | **2** | Unstyled because print.css is missing (see §1). The content itself is complete and honest: approval line, version, "not a certified digital signature". |
| UI code maintainability | **5** | The `html`/`mount`/`delegate` core is small and readable ([`core.js:40-85`](../public/js/core.js)). Deductions: 243 inline styles; large view files (consult.js 647 lines, patient.js 599, kiosk.js 487); doctor colours hard-coded in two server files. |

## 3. Design system as it stands

Full values: [`BHARAT_DOCTOR_DESIGN_TOKENS.json`](BHARAT_DOCTOR_DESIGN_TOKENS.json).

- **Colour.**
  - 31 custom properties: surfaces, three inks, two lines, primary ×4, and caution/critical/success/info/violet each with a soft variant, plus focus.
  - Semantic soft pairs all pass AA (5.1–6.3:1).
  - `--ink-3` (#7B8A8E) does not pass, yet it carries table headers, glance labels, hints and the calendar's "Passed" slots.
- **Typography.**
  - Inter, then Noto Sans Telugu, Devanagari and Kannada, then system fonts.
  - Base size: 15px (staff), 17px (patient), and fluid `clamp()` on the kiosk (prompt 28–40px, token 96–150px).
  - There is no type scale token. The most used sizes are 14, 13, 12.5 and 12px.
  - Labels use the UPPERCASE 12px ink-3 pattern.
- **Shape.**
  - Radius tokens are 8, 12 and 16px, but the literals 10px (buttons and inputs), 14px and 18px dominate.
  - Shadows are three tokens with a teal-tinted rgba.
- **Spacing.** There are no tokens. Most gaps are 10, 8, 6 or 12px.
- **Motion.**
  - One easing token, short durations (50–150ms), and named keyframes: pulse, halo, breathe, shimmer, shake.
  - All of it is disabled under reduced motion.
- **Icons.** One inline-SVG set, 24×24 stroke ([`public/js/icons.js`](../public/js/icons.js)), at 16, 18, 22 and 28px.
- **Components** (all in [`base.css`](../public/css/base.css)):
  - Buttons: primary, soft, ghost, danger and danger-ghost; sizes sm (32px), default (40px) and lg (48px).
  - Inputs: 40px, or 52px for `.lg`.
  - Chips, badges and source tags (`.src`: patient=info, desk=grey, doctor=teal, AI=violet), banners, cards, tables.
  - Drawers, modals, toasts, skeletons, empty states, a live pulse and the PIN pad.
- **Surface-specific CSS:**
  - `staff.css`: shell, OPD lanes, calendar, consult, command bar, recording.
  - `kiosk.css`: orb, large buttons, token.
  - `app.css`: patient cards, player, medicine slots, bottom sheet.

## 4. Screen inventory

The routes come from [`public/js/staff.js:7-25`](../public/js/staff.js) (role navigation), [`kiosk.js`](../public/js/kiosk.js) (screens) and [`patient.js`](../public/js/patient.js).

| # | Screen | Route / file | Who | Screenshots | Observations |
|---|---|---|---|---|---|
| 1 | Landing | `/`, `public/index.html` (inline CSS) | All | [1440](screenshots/01-landing/landing-1440.png) · [768](screenshots/01-landing/landing-768.png) · [375](screenshots/01-landing/landing-375.png) | Three "doors". This is the only place the product brand shows. Its styles are inline, separate from base.css. |
| 2 | Staff sign-in, PIN | `/staff`, staff.js:70-110 | Staff | [list](screenshots/02-staff-signin/signin-1440.png) · [PIN](screenshots/02-staff-signin/signin-pin-1440.png) · [wrong PIN](screenshots/02-staff-signin/signin-wrong-pin-1440.png) · [375](screenshots/02-staff-signin/signin-375.png) | The left brand panel is a large gradient with little content. The avatar is purple in the list but teal on the PIN step. Wrong-PIN feedback uses a shake animation plus text. |
| 3 | OPD Command Center | `#/opd`, opd.js | Desk, owner | [1440](screenshots/03-desk/opd-command-center-1440.png) · [768](screenshots/03-desk/opd-command-center-768.png) · [375](screenshots/03-desk/opd-command-center-375.png) · [urgent banner](screenshots/03-desk/urgent-alert-banner-1440.png) | 6 KPI tiles, 4 quick actions, doctor strips with status selects, 4 lanes, plus "Needs a person" and "Done today". Card meta is truncated at 1440. |
| 4 | Calendar (day/week) | `#/calendar`, calendar.js | Desk, owner, doctor | [day 1440](screenshots/03-desk/calendar-day-1440.png) · [768](screenshots/03-desk/calendar-day-768.png) · [375](screenshots/03-desk/calendar-day-375.png) · [week](screenshots/03-desk/calendar-week-1440.png) | Doctor columns have a 4px colour top border. "Passed" slots are ink-3 on surface (3.58:1). The "via kiosk" tag is useful. |
| 5 | Block time / reschedule | calendar.js | Desk, owner | [before](screenshots/04-reschedule/calendar-before-block-1440.png) · [after](screenshots/04-reschedule/calendar-after-block-1440.png) · [after 375](screenshots/04-reschedule/calendar-after-block-375.png) | Blocked ranges use stripes. Moved patients are listed with notification status. |
| 6 | Vitals Mode | `#/vitals`, vitals.js | Desk, owner | [1440](screenshots/03-desk/vitals-mode-1440.png) · [375](screenshots/03-desk/vitals-mode-375.png) | Filled inputs turn #FFFBE6. Voice entry is available. |
| 7 | Queue | `#/queue`, queue.js | Desk, owner | [1440](screenshots/03-desk/queue-1440.png) · [375](screenshots/03-desk/queue-375.png) | A table view of the same data as OPD. |
| 8 | Registration drawer | register.js | Desk, owner | [1440](screenshots/03-desk/registration-drawer-1440.png) · [375](screenshots/03-desk/registration-drawer-375.png) | A 560px drawer that becomes full-width on phones. |
| 9 | Call list, Export | calls.js, export.js | Desk, owner | [calls](screenshots/03-desk/call-list-1440.png) · [export](screenshots/03-desk/export-1440.png) | Both use simple table patterns. |
| 10 | Voice command panel | command.js | All staff | [open](screenshots/05-voice-command/panel-open-1440.png) · [375](screenshots/05-voice-command/panel-open-375.png) · [listening](screenshots/05-voice-command/listening-1440.png) · [answer](screenshots/05-voice-command/answer-read-only-1440.png) · [preview](screenshots/05-voice-command/preview-change-1440.png) · [clarify](screenshots/05-voice-command/clarify-or-answer-1440.png) · [refused](screenshots/05-voice-command/refused-approval-1440.png) | A 720px panel. "You typed / You said" echo plus an intent chip; "Check before it happens" preview with Confirm, Cancel and "Change what I said". |
| 11 | Consultation | `#/consult/:id`, consult.js | Doctor, owner-doctor | [glance](screenshots/06-doctor/consult-glance-1440.png) · [768](screenshots/06-doctor/consult-glance-768.png) · [375](screenshots/06-doctor/consult-glance-375.png) · [trends](screenshots/06-doctor/consult-history-trends-1440.png) | Three columns at ≥1281px: queue, glance and notes, Rx composer. The quick questions sit under "Ask:". |
| 12 | Rx composer states | consult.js:205-262 | Doctor | [unsure](screenshots/06-doctor/rx-draft-unsure-1440.png) · [ready](screenshots/06-doctor/rx-ready-to-approve-1440.png) · [approved](screenshots/06-doctor/rx-approved-voice-note-1440.png) | "Draft · Not shared" badge; red-outlined missing field with an inline reason; the approved card has a Kannada voice-note preview, Print, and "Edit (new version)". |
| 13 | Consultation recording | consult.js:17, 340-460 | Doctor | [consent](screenshots/06-doctor/recording-consent-1440.png) · [ticked](screenshots/06-doctor/recording-consent-ticked-1440.png) · [live](screenshots/06-doctor/recording-live-1440.png) · [paused](screenshots/06-doctor/recording-paused-1440.png) · [stopped](screenshots/06-doctor/recording-stopped-ready-to-generate-1440.png) · [draft](screenshots/06-doctor/recording-draft-review-1440.png) | Consent modal, then a caution banner with a timer, then a step list, then a draft where every field carries a source tag and the quoted words. The step list shows four grey steps plus "Nothing was transcribed yet" after an empty recording, which reads as stuck. |
| 14 | Owner Today | `#/today`, owner.js | Owner | [1440](screenshots/07-owner/today-dashboard-1440.png) · [768](screenshots/07-owner/today-dashboard-768.png) · [375](screenshots/07-owner/today-dashboard-375.png) | A bottleneck banner at the top (good); "Effort saved · measured today, from real events, not targets" is honest labelling. |
| 15 | Setup, Audit | setup.js, audit.js | Owner | [clinic](screenshots/07-owner/setup-clinic-1440.png) · [doctors](screenshots/07-owner/setup-doctors-1440.png) · [audit](screenshots/07-owner/audit-log-1440.png) | Standard forms and tables. |
| 16 | Kiosk locked, welcome | `/kiosk` | Patients | [locked](screenshots/08-kiosk/locked-768.png) · [welcome 768](screenshots/08-kiosk/welcome-768.png) · [1440](screenshots/08-kiosk/welcome-1440.png) · [375](screenshots/08-kiosk/welcome-375.png) · [Telugu](screenshots/08-kiosk/welcome-telugu-768.png) | The welcome has a 4-script headline, a 200–260px orb, language chips, and "Type?" and "Help?" at the bottom. There is a lot of empty space above and below. |
| 17 | Kiosk conversation | kiosk.js:128-200 | Patients | [thinking](screenshots/08-kiosk/talk-consent-thinking-768.png) · [speaking](screenshots/08-kiosk/talk-consent-speaking-768.png) · [phone](screenshots/08-kiosk/talk-phone-768.png) · [keypad](screenshots/08-kiosk/talk-phone-keypad-768.png) · [next step](screenshots/08-kiosk/talk-next-step-768.png) · [375](screenshots/08-kiosk/talk-next-step-375.png) · [returning](screenshots/08-kiosk/talk-returning-patient-768.png) · [typed](screenshots/08-kiosk/typed-form-768.png) | Step chips (Phone, You, Problem, Medicines, Doctor, Check); a 150px orb that drops to 88px on confirmation steps; yes/no buttons at 84px. |
| 18 | Kiosk booked, urgent | kiosk.js | Patients | [booked 768](screenshots/08-kiosk/booked-qr-768.png) · [1440](screenshots/08-kiosk/booked-qr-1440.png) · [urgent 768](screenshots/08-kiosk/urgent-768.png) · [375](screenshots/08-kiosk/urgent-375.png) | Token at 96–150px, a QR with 3 steps, and a "No smartphone?" line. The urgent screen is full red (#8E1A12, 9.10:1), mentions 108, and shows a "staff alerted" status that looks like a disabled button. |
| 19 | Patient login, PIN | `/app` | Patients, family | [375](screenshots/09-patient/login-375.png) · [1440](screenshots/09-patient/login-1440.png) · [error](screenshots/09-patient/login-error-375.png) · [PIN setup (te)](screenshots/09-patient/first-pin-setup-telugu-375.png) · [who](screenshots/09-patient/who-picker-375.png) | Simple and centred. Language chips under the form. |
| 20 | Patient today, medicines, visits, notices, Ask | patient.js | Patients | [today](screenshots/09-patient/today-token-375.png) · [768](screenshots/09-patient/today-token-768.png) · [1440](screenshots/09-patient/today-token-1440.png) · [meds](screenshots/09-patient/medicines-375.png) · [visits](screenshots/09-patient/visits-player-375.png) · [preparing](screenshots/09-patient/player-preparing-or-loading-375.png) · [playing](screenshots/09-patient/player-playing-375.png) · [notices](screenshots/09-patient/notices-375.png) · [Ask](screenshots/09-patient/ask-sheet-375.png) · [te visits](screenshots/09-patient/visits-telugu-375.png) · [te meds](screenshots/09-patient/medicines-telugu-375.png) | Bottom nav, a hero token card, the talking-prescription player, and an Ask FAB. At 1440 it is a stretched phone layout. |
| 21 | Print: prescription, slip, export | `src/routes/print.js` | Staff, patients | [A4](screenshots/10-print/prescription-a4-1440.png) | **Unstyled (missing print.css).** |
| 22 | No-key fallbacks | — | All | [kiosk](screenshots/11-fallback-no-keys/kiosk-welcome-typed-only-768.png) · [command](screenshots/11-fallback-no-keys/command-typing-only-1440.png) · [consult](screenshots/11-fallback-no-keys/consult-no-voice-1440.png) · [player](screenshots/11-fallback-no-keys/patient-player-unavailable-375.png) · [device voice](screenshots/11-fallback-no-keys/patient-player-device-voice-375.png) | These degrade gracefully: Dictate is hidden, "Type dictation" stays, and the player falls back to the phone's own voice with a label. |

## 5. Voice-first audit

### Kiosk (primary voice surface)
- **Mic placement.**
  - The start orb is the single dominant element: 200–260px, centred, with a halo.
  - In conversation, the orb sits below the prompt and the answer controls. It shrinks to 88px on yes/no and choice steps, so the buttons lead there ([`kiosk.js:143`](../public/js/kiosk.js)).
  - This is good. On the keypad step, though, the full-size orb sits under the Send button and pushes the screen past 1024px tall at 768 width ([keypad](screenshots/08-kiosk/talk-phone-keypad-768.png)).
- **Orb states.** Idle, listening, thinking and speaking each change the icon (mic, stop, sparkle, volume), the colour (teal, red, pale teal, teal with halo) and a text label in `role="status"`.
  - Listening uses red (#E0483C to #B42318), the same hue as critical alerts. In a clinic, red can read as "error" or "emergency".
  - Under reduced motion, the listening pulse disappears, so the state relies on colour, icon and label. That is still adequate, because the label is there.
- **Captions and turn-taking.**
  - The prompt is shown as text, and "Hear again" replays it. "What I heard" echoes the transcript ([`kiosk.js:145`](../public/js/kiosk.js)).
  - Hands-free listening restarts 250ms after the kiosk stops speaking, to avoid self-echo ([`kiosk.js:277`](../public/js/kiosk.js)).
  - There is no visible "your turn" cue apart from the state label changing.
- **Manual interruption.**
  - Tapping the orb while it speaks stops speech and starts listening (barge-in).
  - "Pause listening" mutes, and the keypad and typing cancel recording ([`kiosk.js:408-415`](../public/js/kiosk.js)).
  - Typing is not offered on phone, consent, read-back, doctor, person or choice steps ([`kiosk.js:146,150`](../public/js/kiosk.js)). Those steps have buttons or a keypad instead, but a patient who cannot speak and does not see the "Type?" link on the welcome screen has no visible text path there.
- **Confirmation.** Yes/no buttons are 84px. Spoken yes/no is accepted, scoped to the pending question. The read-back happens on the voice path; numbers entered on the keypad skip the spoken read-back ([phone-confirm shot](screenshots/08-kiosk/talk-phone-confirm-768.png)).
- **Error and fallback.** With no key, the kiosk shows typed-only mode and a demo button ([no-key](screenshots/11-fallback-no-keys/kiosk-welcome-typed-only-768.png)). Mic-denied messaging is described in code but was not captured, because the fake device always grants access.

### Staff
- **Entry points:** the topbar pill (every screen, plus the `/` shortcut), "Speak a task" (OPD), "Dictate" (Rx composer), "Record consultation" (consult), and voice in Vitals Mode.
  - That is four different visual treatments of the mic: pill, soft button, primary small button and primary large button.
- **Pattern:** say or type, echo "You said / You typed" plus an intent chip, then either an answer, a "Check before it happens" preview (Confirm / Cancel / Change what I said), or a refusal with the reason ([`command.js:97-116`](../public/js/command.js)). Unambiguous and safe.
- **Contradictions:**
  - With no key, the helper line still says "Tap the mic and speak".
  - The topbar keeps its mic icon even though voice is unavailable.
  - "Speak a task" still shows on OPD.

### Patient app
- **Talking prescription:** a 64px play button with the label "Listen to your prescription", plus the "Read it" text right below. This is a strong low-literacy pattern. Its states (preparing, playing, failed, device-voice fallback) are labelled.
- **"Ask" FAB:** voice or text questions. It overlaps content at the bottom of cards ("Print / PDF").

## 6. Brand audit

| Element | Current | Observation |
|---|---|---|
| Name in product | "Bharat Doctor" on the landing page, sign-in footer, command placeholder | The working screens carry the clinic's identity (white-label). That is reasonable for clinics, but the product has no visible signature. |
| App icon | [`icon.svg`](../public/icons/icon.svg): teal rounded square, white abstract glyph, mint dot | The glyph is ambiguous. It is not legible as a letter, and the mint dot (#8FE3D3) appears nowhere else in the UI. |
| Clinic mark | Initials in a teal square ("RF") | Generated per clinic. A logo upload exists for print but is not used in the staff, kiosk or patient headers. |
| Colour | Teal #076B66 plus neutrals; semantic colours | Calm and trustworthy, but indistinguishable from many health apps. No secondary brand colour; violet is used for AI and the desk role. |
| Typography | Inter + Noto Indic | Neutral and highly legible, with no personality. The Indic support is a real strength and should be kept. |
| Voice motif | The kiosk orb (gradient, halo, breathe) | This is the most distinctive brand asset, but it is used only on the kiosk. The staff mic is a plain circle. |
| Tone of copy | Plain, short, reassuring ("Nothing is shared until you approve", "from real events, not targets") | A strong and consistent brand voice that is worth formalising. |
| Manifest | `app.webmanifest` name "My clinic"; kiosk manifest has an SVG icon only | When installed, the patient app is called "My clinic". This is neutral, but it loses both the product and the clinic names. |

## 7. Frontend architecture (as it affects design)

- **Stack:** no build step; ES modules served from `public/js`.
  - `core.js` provides `html` tagged templates with auto-escaping, `raw()`, `mount()`, `delegate()` (event delegation on `data-act`), `overlay()`, `confirmDialog()`, `toast()`, and SSE `live()`.
- **Views:** `staff.js` lazy-loads one module per view (`VIEWS[target].load()`, [`staff.js:222`](../public/js/staff.js)). The kiosk and patient app are single modules with a `screen` state.
- **Styling:**
  - 4 CSS files, about 930 lines, with long single-line rules. 570 `var(--…)` uses against 66 literal colours.
  - Components are class conventions, not encapsulated components. Any uplift is CSS-first and safe as long as class names and `data-act` hooks are kept.
- **Inline styles:** 243 `style="…"` attributes in JS (the most are in consult, patient, setup and register). Restyling these needs JS edits, which raises risk.
- **i18n:**
  - Kiosk strings live in a per-key object with four languages ([`kiosk.js:26-28`](../public/js/kiosk.js)); patient strings are in `patient-i18n.js`.
  - Staff is English only.
  - The kiosk sets `document.documentElement.lang`; the patient app does not.
- **Safe uplift surface:** tokens in `:root`, `.btn`, `.input`, `.card`, `.badge`, `.src`, `.banner`, `.chip`, the shell (rail and topbar), kiosk `.orb` and `.k-btn`, patient `.p-card` and the player.
  - These are pure CSS and change no behaviour.
- **Riskier surface:** anything with inline styles, the Rx composer markup (validation hooks: `.rx-item.unsure`, `.err`, `data-k`), recording steps, and the command panel states.

## 8. High-risk workflows (design must preserve these controls)

The audit recommends **no removal or weakening** of any of these.

| Workflow | Control in place | Where | Design risk to watch |
|---|---|---|---|
| Prescription approval | Only a deliberate tap on "Approve & share" by the patient's doctor; the server validates unsure, dose, days and quantity; voice approval is refused and audited | [`consult.js:225,607`](../public/js/consult.js), [`src/rx.js:215-229`](../src/rx.js), [`src/actions.js:222-226`](../src/actions.js) | The button looks enabled while issues exist; a redesign should *add* a pre-tap summary of blocking issues, not hide the button. Keep "Draft · Not shared" and "Approved v1" badges prominent. |
| Unclear dictation | `mark.unsure` / `.rx-item.unsure`, the "Not said in the dictation" inline reason, alternatives | [`consult.js:136,232-247`](../public/js/consult.js) | These rely on yellow (#E2B23A) and red; keep an icon and text alongside the colour. |
| Re-approval and versions | "Editing creates version N+1. The patient keeps seeing version N until you approve" | [`consult.js:261`](../public/js/consult.js) | Keep the version visible on screen and in print. |
| Consultation recording | A consent modal; Start stays disabled until "{name} agreed" is ticked; a "They said no" path; a visible timer; Pause; auto-stop at 20 min; audio not stored | [`consult.js:345,451-454`](../public/js/consult.js) | Keep the recording banner unmissable (it is currently caution yellow) and the consent gate. |
| Draft from conversation | Every field is source-tagged ("Patient said", "You said", "Speaker unclear: check", "Not stated") with the quoted words; medicines arrive marked unclear | [draft](screenshots/06-doctor/recording-draft-review-1440.png) | Source tags are the core trust signal. Do not drop them for visual simplicity. |
| Voice commands that change data | Preview, then explicit Confirm; idempotent retry after a lost connection; role scoping | [`command.js:97-100,194,251-259`](../public/js/command.js) | Keep "Check before it happens" as a distinct card, never auto-confirm. |
| Patient identity at the kiosk | Phone read-back (last 4 digits) and "Is this you?" for returning patients | [returning](screenshots/08-kiosk/talk-returning-patient-768.png) | The keypad path skips the read-back; a redesign should keep or extend confirmation, not remove it. |
| Patient-app access | Phone + PIN; one-time QR (10 min); the family "who" picker; data scoped server-side | [login](screenshots/09-patient/login-375.png), [who](screenshots/09-patient/who-picker-375.png) | The caregiver access model (BD-153) is an open product decision; design should not imply shared-PIN access is final. |
| Urgent / danger signs | Full-red kiosk screen with the 108 number and staff alert; staff banner; owner KPI | [urgent](screenshots/08-kiosk/urgent-768.png), [staff banner](screenshots/03-desk/urgent-alert-banner-1440.png) | Keep red exclusive to urgent. Today it is also the kiosk "listening" colour. |
| Role authorisation | Nav filtered by role ([`staff.js:19-25`](../public/js/staff.js)); the server enforces | — | A redesign must not show actions a role cannot perform. |

## 9. Defects found during the audit

> **Update, 28 Nov 2026 (after the audit, on the owner's go-ahead):** D1, D2 and D6 are fixed. Added `public/css/print.css`; fixed the label in `consult.js:358`; the command bar, its helper text, its suggestions heading and the OPD "Speak a task" button now switch to typing wording when no voice key is set. The screenshots in `10-print/`, `06-doctor/rx-approved-voice-note-1440.png` and `11-fallback-no-keys/command-typing-only-1440.png` show the fixed state. The scores in §2 describe the build *before* these fixes.

| # | Severity | Defect | Evidence |
|---|---|---|---|
| D1 | High (output) | `/css/print.css` is missing, so all print pages are unstyled | [`src/routes/print.js:20`](../src/routes/print.js), `git log --all -- public/css/print.css` is empty, [screenshot](screenshots/10-print/prescription-a4-1440.png) |
| D2 | Medium (visible copy) | "Save &amp;amp; generate draft": the entity is escaped twice | [`public/js/consult.js:358`](../public/js/consult.js) |
| D3 | Low | The staff avatar colour differs between the list (role colour) and the PIN step (default teal) | [`staff.js:78` vs `:84`](../public/js/staff.js) |
| D4 | ~~Low (a11y)~~ **Withdrawn** | ~~The patient app never updates `<html lang>`~~. This was wrong: `public/js/patient.js:95` and `:557` set `document.documentElement.lang`. The original search output was truncated. | — |
| D5 | Low | Staff loads Indic fonts at 400/600, but the CSS uses 700/800, so bold is synthesised | `public/staff.html` font link |
| D6 | Low (UX) | No-key command panel says "Tap the mic and speak" | [screenshot](screenshots/11-fallback-no-keys/command-typing-only-1440.png) |
