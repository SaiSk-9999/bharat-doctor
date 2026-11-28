# Bharat Doctor 2.0: UI uplift opportunities

**Date:** 28 Nov 2026 · Source: [`BHARAT_DOCTOR_CURRENT_DESIGN_AUDIT.md`](BHARAT_DOCTOR_CURRENT_DESIGN_AUDIT.md). These are proposals only; nothing has been changed.

**How to read this**
- **Priority:**
  - **P0:** broken or misleading now.
  - **P1:** a clear usability or accessibility gain, low risk.
  - **P2:** system and brand work.
  - **P3:** nice to have.
- **Complexity:**
  - **S:** CSS or a single-line change, under 1 hour.
  - **M:** a few files, or CSS plus inline-style clean-up, about half a day.
  - **L:** cross-surface work or new assets, 1 day or more.
- **Risk:**
  - **Low:** CSS only, no behaviour change.
  - **Med:** touches JS markup or class hooks.
  - **High:** touches a clinical-safety control. Treat these as additive only.
- **Benefit** is reasoned from the heuristic review. None of it is measured.
- **Guardrail:** no item removes or weakens consent, identity confirmation, preview-before-change, physician approval, source tags or version labels. Where a safety control is involved, the item *adds* clarity.

## P0: fix first (broken or misleading): all three fixed on 28 Nov 2026

| # | Role | Screen | Issue | Proposed change | Benefit | Cx | Risk |
|---|---|---|---|---|---|:-:|:-:|
| 1 | Doctor, patient, desk | Print: prescription, slip, export | `public/css/print.css` is missing, so the printouts are raw HTML ([`src/routes/print.js:20`](../src/routes/print.js)) | Create print.css for the classes print.js already emits (`.sheet .hdr .mono .pt .cc .rx .blk .approved .toolbar .no-print .pad`): A4 page, clinic header, readable Rx table, approval footer | The prescription is the patient's take-home record; today it looks broken | M | Low |
| 2 | Doctor | Consult → recording card | "Save &amp;amp; generate draft" ([`consult.js:358`](../public/js/consult.js)) | Use a literal `&` inside the interpolated string, or `raw()` | Removes visible broken text on a clinical screen | S | Low |
| 3 | Desk, owner | Command panel, no key | The helper says "Tap the mic and speak" while the voice key is missing; the topbar mic and "Speak a task" stay visible | When voice is off, change the helper to "Type your request" and show a keyboard icon in the pill | Avoids a promise the app cannot keep | S | Med |

## P1: usability and accessibility, low risk

| # | Role | Screen | Issue | Proposed change | Benefit | Cx | Risk |
|---|---|---|---|---|---|:-:|:-:|
| 4 | All | All | `--ink-3` #7B8A8E is 3.58:1 on white and 3.33:1 on canvas; it is used for 11–13px labels, hints and "Passed" slots | Darken `--ink-3` to reach ≥4.5:1 on every surface it sits on. Computed: #647478 gives 4.53:1 on canvas but 4.30:1 on primary-soft; #5F6F73 gives 4.87:1 on canvas and 4.63:1 on primary-soft. Alternatively keep it for disabled text only and move labels to `--ink-2` | Readable labels for older doctors and on glare-prone screens | S | Low |
| 5 | All | Forms | Input border `--line` is 1.31:1 (WCAG 1.4.11 asks for 3:1 on control boundaries) | Use a stronger border token for inputs and selects only; keep `--line` for card dividers | Fields are findable, especially on the kiosk and phones | S | Low |
| 6 | Doctor | Rx composer | "Approve & share" looks enabled while items are unsure or missing; issues only appear after the tap. The server correctly refuses ([`src/rx.js:215-226`](../src/rx.js)) | **Additive:** show a live "2 things to check before approving" summary above the button, linking to each item. Keep the button and the server check | Fewer failed approval taps; faster review. Keeps physician control | M | High (additive only) |
| 7 | Patient | Kiosk conversation | The listening orb is red, the same hue as urgent alerts | Give listening its own colour (a strong teal or blue) with the pulse ring; keep red only for urgent screens and stop actions | Red keeps one meaning: emergency | S | Low |
| 8 | Patient | Kiosk keypad | The backspace key is a tiny "←" glyph; the full-size orb pushes the page past the viewport ([keypad](screenshots/08-kiosk/talk-phone-keypad-768.png)) | Use the icon set's backspace at 28px with a label; use the small orb on the keypad step | Easier correction for elders; no scrolling on a 768×1024 kiosk | S | Med |
| 9 | Patient | Kiosk, phone entered on keypad | The keypad path skips the spoken read-back that the voice path uses | **Additive:** show a "98480 12345: is this right?" confirm on the keypad path too | Consistent identity confirmation | M | High (additive only) |
| 10 | Patient | Kiosk steps without typing | Typing is hidden on the phone, consent, read-back, doctor, person and choice steps ([`kiosk.js:146,150`](../public/js/kiosk.js)) | Keep the buttons and keypad; add a persistent small "Type instead" or "Help" link in the footer on every step | Speech-impaired patients always have a visible non-voice path (UAT BD-052) | M | Med |
| 11 | Patient | Patient app | The "Ask" FAB covers "Print / PDF" and the card bottoms ([visits](screenshots/09-patient/visits-player-375.png)) | Add bottom padding equal to FAB height plus margin on scroll containers, or dock Ask into the bottom nav | No hidden actions | S | Low |
| 12 | Patient | Patient app header | "Priya Sharma · Switch" wraps to two lines at 375px | Put the name on one line with ellipsis; make "Switch" its own small button | Cleaner header; clearer family switching | S | Med |
| 13 | Patient | Patient app | `<html lang>` stays "en" in Telugu, Hindi and Kannada | Set `document.documentElement.lang` on language change (as the kiosk does) | Screen readers and the browser pick the right voice and hyphenation | S | Low |
| 14 | Patient | Medicines | Morning and afternoon slot text is 4.17 and 4.16:1 | Darken the slot text colours slightly | Readable schedule | S | Low |
| 15 | Desk | OPD Command Center | Card meta truncates ("Dr Srinivas Rao · 6:0…") at 1440 | Two-line meta (time · doctor, then complaint); drop the doctor name when the lane is filtered to one doctor | The time is the key fact at the desk and is currently cut off | M | Med |
| 16 | Doctor | Recording card | After an empty or failed transcription, four grey steps plus "Nothing was transcribed yet" look stuck | Show an explicit state: "We didn't catch any speech. Record again or write notes", with the primary action | Clear recovery | S | Med |
| 17 | Desk | Staff sign-in | The avatar is purple (role colour) in the list but teal on the PIN step ([`staff.js:78,84`](../public/js/staff.js)) | Use the same role colour on both | Recognisable identity across steps | S | Low |
| 18 | Desk | Staff sign-in | A large empty gradient panel | Use it for the clinic name and logo plus "Today: 15 booked", or reduce it to a band | Better use of the first screen staff see every day | S | Low |
| 19 | Staff | Staff (all) | Indic fonts load at 400/600, but the CSS asks for 700/800 (bold is synthesised) | Align the font link weights with the weights used | Crisper Telugu, Hindi and Kannada names | S | Low |

## P2: design system and brand

| # | Role | Area | Issue | Proposed change | Benefit | Cx | Risk |
|---|---|---|---|---|---|:-:|:-:|
| 20 | All | Tokens | 66 hex literals outside `:root`; near-duplicates (#7B8A88, #C0392B, #1F7A4D) | Add the missing tokens (`--line-strong`, `--caution-ink`, `--info-ink`, `--success-ink`, `--unsure`, `--unsure-soft`, slot colours), then replace the literals | Recolouring becomes a one-file change, which a rebrand needs | M | Low |
| 21 | All | Type scale | 33 font sizes (12, 12.5, 13, 13.5, 14, 14.5 …) | Define about 8 steps (e.g. 12/13/14/15/17/20/24/30 + kiosk display) as tokens; map the existing sizes to the nearest step | Visual rhythm; easier theming | M | Low |
| 22 | All | Radius, spacing, z-index, breakpoints | 23 radius values, no spacing tokens, 11 z-index values, literal breakpoints | Tokenise: radius (6/10/14/18/pill), spacing (4/6/8/12/16/24), z layers (nav, sticky, drawer, modal, toast) | Consistency; fewer stacking bugs | M | Low |
| 23 | All | Inline styles | 243 `style="…"` in JS | Move the repeated ones to classes. `.row`, `.stack`, `.grow`, `.spacer`, `.small`, `.xs` and `.faint` already exist in base.css; add gap and margin utilities for the common inline values (gap 8 and 10px) | Restyling no longer needs JS edits | L | Med |
| 24 | All | Brand | The product name is nearly invisible; the icon glyph is ambiguous; the manifest is "My clinic" | Brand exploration (see [`BHARAT_DOCTOR_DESIGN_SYSTEM_SUMMARY.md`](BHARAT_DOCTOR_DESIGN_SYSTEM_SUMMARY.md)): wordmark, icon, a "Powered by Bharat Doctor" signature, manifest naming that combines clinic and product | A recognisable product for the hackathon and pilots | L | Low |
| 25 | All | Voice motif | The orb exists only on the kiosk; staff has four different mic treatments | One voice component (idle, listening, thinking, speaking) at three sizes, reused for the topbar, Dictate, Record and the kiosk | Voice-first identity across the product (the hackathon theme) | L | Med |
| 26 | Owner | Today dashboard | 8 KPIs, then a table, then 12 equally weighted tiles | Group them into "Right now", "Doctors" and "Today's outcome", with secondary tiles collapsed | Faster bottleneck read (pilot target ≤30 s) | M | Low |
| 27 | Patient | Patient app at 768/1440 | Stretched phone layout on wide screens | Constrain to a max width of about 560px, centred | Looks intentional on a tablet or laptop | S | Low |
| 28 | All | Clinic logo | The logo is supported in print but not in the app headers | Use the uploaded logo in the staff, kiosk and patient headers when present | The clinic's own brand, as white-label | M | Low |

## P3: polish

| # | Role | Area | Proposed change | Cx |
|---|---|---|---|:-:|
| 29 | Patient | Kiosk welcome | Reduce empty space; bring "Type?" and "Help?" closer to the orb at a larger size | S |
| 30 | Patient | Kiosk urgent | Make "staff alerted" read as a status, not a disabled button (no button shape, check icon) | S |
| 31 | All | Pills | Unify 99px and 999px | S |
| 32 | Staff | Dark mode | Not present; consider it only after tokenisation (#20–22) | L |
| 33 | All | Motion | Tokenise durations (fast 100ms, base 150ms) | S |

## Suggested order

1. **Today (hackathon-safe, low risk):** #1, #2, #3, #4, #5, #7, #11, #13, #14, #17, #19. Mostly CSS; about 1 day in total.
2. **Before pilot:** #6, #8, #9, #10, #12, #15, #16, #18 (UX and safety-additive changes; need retest of UAT flows BD-0xx and POST-0xx).
3. **Rebrand track:** #20 to #23 first (tokens make the rebrand cheap), then #24 and #25, then #26 to #28.

## Components that can be uplifted safely (CSS-only)

`:root` tokens · `.btn` variants · `.input` / `.select` · `.card` · `.badge` · `.src` source tags (keep the four meanings) · `.banner` · `.chip` · `.seg` · `.table` · `.drawer` / `.modal` surfaces · `.toast` · `.skel` · `.empty` · staff `.rail` / `.topbar` · `.cmd-trigger` · kiosk `.orb` states, `.k-btn`, `.k-token` · patient `.p-card`, `.hero`, player, slot colours.

Keep these hooks unchanged: `data-act`, `data-k`, `data-nav`, `.rx-item.unsure`, `.rx-item.err`, `.unsure-note`, `#rec-consent`, the `role="status"` and `aria-live` regions, and `.k-state`.
