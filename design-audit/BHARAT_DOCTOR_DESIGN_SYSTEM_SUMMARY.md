# Bharat Doctor: design system summary (brief for a brand designer)

**Date:** 28 Nov 2026 · Describes the product **as built** at commit `f596644`. It is written so a designer who has never seen the code can propose a new brand and visual system that fits the product's constraints.

Detail and evidence:
- [`BHARAT_DOCTOR_CURRENT_DESIGN_AUDIT.md`](BHARAT_DOCTOR_CURRENT_DESIGN_AUDIT.md)
- [`BHARAT_DOCTOR_DESIGN_TOKENS.json`](BHARAT_DOCTOR_DESIGN_TOKENS.json)
- [`screenshots/README.md`](screenshots/README.md)

---

## 1. The product in one paragraph

Bharat Doctor is a voice-first outpatient (OPD) system for small Indian clinics with one to six doctors.
- Patients check in at a **kiosk** by talking in Telugu, Hindi, Kannada or English, and get a token number.
- The **front desk** runs the day from an OPD board and calendar, and can speak commands ("Dr. Rao is 30 minutes late").
- **Doctors** see a one-glance patient summary, dictate a prescription, or record the consultation (with consent) to get a draft note. Nothing reaches the patient until the doctor taps **Approve & share**.
- **Patients and family** use a phone web app to see their token, medicines and visits, and to **listen** to their prescription read aloud in their language.
- The **owner** sees a live dashboard.

Built for the Wispr Flow × Scaler hackathon "India Runs on Voice", Healthcare access track.

## 2. Surfaces and users

| Surface | Users | Device | Context | Look today |
|---|---|---|---|---|
| **Kiosk** `/kiosk` | Walk-in patients: elders, low literacy, first-time smartphone users | Tablet at reception, portrait 768×1024 | Noisy waiting room, standing, maybe unwell | Large orb mic, 4-script headline, huge buttons (64–84px), giant token number |
| **Staff** `/staff` | Desk staff, nurses, doctors, owner | Laptop or desktop (1280–1440), sometimes a phone | Busy, repetitive, many interruptions | Left rail + topbar, dense cards and tables, teal on light grey |
| **Patient app** `/app` | Patients and caregivers | Low-to-mid Android phones, 360–390px | At home; reading or listening | Big token card, bottom nav, play-to-listen prescription |
| **Print** | Patients, pharmacies | A4 | Take-home record | Unstyled today (missing stylesheet) |
| **Landing** `/` | Demo audience | Any | First impression | Three "doors" |

Every working surface shows the **clinic's** name and initials. The product is white-label in use; "Bharat Doctor" appears only on the landing page, the sign-in footer and the command placeholder "Speak to Bharat Doctor…".

## 3. Current visual language

- **Mood:** "Calm Clinical Intelligence", the name in the code comment. Quiet, trustworthy, low-chroma. A light theme only.
- **Colour:**
  - Primary teal **#076B66** (hover #055650, soft #E5F4F1, ink #04443F).
  - Neutrals: canvas #F5F7F6, surface #FFFFFF, ink #172B2A, #53646A, #7B8A8E; lines #D9E3E1 and #E8EEED.
  - Semantic: caution #8A5700, critical #B42318, success #147447, info #1559A3, violet #5B45A6 (AI and the desk role). Each has a soft background.
  - Six per-doctor identity colours: #076B66 #6A4FB3 #B4570F #1559A3 #8A3B6E #3C6E2E.
- **Type:** Inter with Noto Sans Telugu, Devanagari and Kannada fallbacks.
  - Base sizes: staff 15px, patient 17px, kiosk prompt 28–40px, kiosk token 96–150px, patient token 76px.
  - Weights 500–800; mostly 600.
- **Shape:** radii 8–18px (buttons 10, cards 12–18, kiosk buttons 18), pill chips, soft teal-tinted shadows.
- **Iconography:** one custom inline-SVG set, 24×24 stroke, line style.
- **Motion:** short (≤150ms) easing. The kiosk orb breathes, haloes and pulses. Everything respects reduced motion.
- **Brand assets:**
  - App icon: a teal rounded square, an abstract white glyph and a mint dot.
  - There is no wordmark, illustration or photography.

## 4. Things a new brand must carry (functional meaning, not style)

These are the semantics the UI relies on. A rebrand can change how they look but must keep them **distinct and recognisable**.

| Meaning | Where | Today |
|---|---|---|
| **Urgent / danger sign** | Kiosk full-screen alert, staff banner, badges | Critical red; full-bleed #8E1A12 on the kiosk. *It should be exclusive to urgent; today listening also uses red.* |
| **Draft, not shared** vs **Approved vN** | Prescription header | Caution-yellow badge vs green badge with version |
| **Unclear when spoken** | Dictated medicine names | Yellow highlight #FFE7A3 with #E2B23A border plus a text note |
| **Missing, must fill** | Prescription fields | Red outline plus an inline reason |
| **Who said it** (source tags) | Patient data, drafts | Patient = blue, Desk = grey, Doctor = teal, AI = violet; drafts add "Patient said", "You said", "Speaker unclear", "Not stated" |
| **Voice states** | Kiosk orb, staff mic | Idle, Listening, Thinking, Speaking: icon, colour and a text label |
| **Check before it happens** | Voice command preview | A bordered card with an eye icon, then Confirm / Cancel / Change what I said |
| **Recording in progress** | Consultation | Caution banner plus a red dot and a timer |
| **Doctor identity** | Calendar columns, OPD strips, owner table | Per-doctor colour bar; needs a non-colour cue as well |
| **Medicine time of day** | Patient medicines | Morning amber, afternoon orange, night indigo |
| **Live data** | Topbar | A pulsing dot labelled "Live" |

## 5. Hard constraints for any new design

1. **Four scripts, often on one screen.** Latin, Telugu, Devanagari and Kannada. Indic scripts need more line height and vertical room, and words run long. The type family must have matching Indic companions in at least 400/600/700.
2. **Elders and low literacy.**
   - Kiosk touch targets ≥64px and the yes/no buttons are 84px today.
   - Icons always come with a label, and every spoken prompt is also shown as text.
3. **Contrast.** Text must be ≥4.5:1 and control borders ≥3:1. The current tertiary grey (3.3–3.6:1) and input borders (1.3:1) fail; do not carry them over.
4. **Low-end Android and slow networks.**
   - No heavy imagery or web-font bloat.
   - There is no build step: plain CSS custom properties and vanilla JS, so the system must be expressible as CSS variables and class names.
5. **Clinical safety is visible design.** The approval button, draft/approved badges, consent modal, source tags, unclear and missing flags, version notes, and the preview-before-change card must stay prominent. Do not simplify them away.
6. **White-label.** The clinic's name and logo lead on clinic-facing screens. The product brand needs a secondary, respectful place, such as a "Powered by" signature, the app icon or the voice motif.
7. **Voice is the hero, but never the only way.** Every voice action has a visible tap or typing equivalent, and each must look like a first-class option.
8. **Red means urgent.** Reserve it.
9. **Print.** The prescription must print legibly in black and white on A4: clinic header, doctor registration number, a medicine table, approval line and version.

## 6. Where the current design is weak (opportunities for the brand)

- **Low recognisability.** Generic healthcare teal, an ambiguous icon glyph, and a product name that is almost absent.
- **The voice motif is underused.** The kiosk orb is the most ownable element, but staff screens use four unrelated mic treatments.
- **The system is under-enforced.** Tokens exist, but there are 66 hard-coded colours, 33 font sizes, 23 radii and 243 inline styles. A rebrand should come with a tighter token set (type scale, spacing, radius, z-layers).
- **The first screens are flat.** Staff sign-in has a big empty gradient panel; the kiosk welcome has a lot of unused space.
- **The print output is unstyled.**

## 7. Strengths worth keeping

- The calm, uncluttered clinical tone and plain-language copy: "Nothing is shared until you approve", "from real events, not targets".
- The multilingual kiosk headline in all four scripts at once.
- The source-tagging system and its clear draft/approved states.
- The big-number patterns (token, KPIs) and the listen-plus-read prescription.
- Accessible semantic colour pairs (all ≥5.1:1 on their soft backgrounds).

## 8. What to deliver (suggested brief)

1. Brand idea and name treatment:
   - a wordmark for "Bharat Doctor"
   - an app icon that works at 48px and on a teal or white home screen
   - a "Powered by" lock-up next to a clinic logo
2. A voice motif: one mic/orb component in 4 states (idle, listening, thinking, speaking) and 3 sizes (kiosk 150–260px, button 48px, inline 32px). It must not use red for listening.
3. A colour system:
   - primary, neutrals and semantics, with contrast proof on canvas and surface
   - 6 doctor colours that work beside the semantics
   - three time-of-day slot colours
4. A type scale (about 8 steps plus kiosk display), proven in Telugu, Devanagari and Kannada at 375px and on a 768px kiosk.
5. Spacing, radius, elevation and motion tokens, delivered as CSS custom properties.
6. Key screens to restyle (screenshots are in `screenshots/`):
   - kiosk welcome, conversation and booked screens
   - OPD Command Center
   - consultation with the Rx composer
   - patient Today and Visits with the player
   - the A4 prescription
7. A hand-off as a `:root` variable list mapped to the current token names (see the tokens JSON), so engineering can apply it CSS-first.
