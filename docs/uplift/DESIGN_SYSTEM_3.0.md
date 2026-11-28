# Bharat Doctor design system 3.0: "Human-Centered Intelligence"

**Promise:** *You speak. Care begins.* **Identity:** calm white surfaces, one confident blue, and clinical colours that keep their own meanings.
The tokens live in `public/css/base.css :root`, and every surface reads them (staff, kiosk, patient). `public/css/print.css` keeps its own small, self-contained set so the printouts work standalone.

## 1. Colour tokens (implemented)

| Role | Token | Value | Use |
|---|---|---|---|
| Brand / primary | `--primary` | `#1763DC` | Primary buttons, links, selection, focus |
| Hover / pressed | `--primary-hover` / `--primary-pressed` | `#1454BE` / `#10459B` | Interaction states |
| Soft selection | `--primary-soft` | `#EFF6FF` | Active nav, selected chips |
| Ink on soft | `--primary-ink` | `#1348A1` | Text on `--primary-soft` |
| Canvas / surface / surface-2 | `--canvas` `--surface` `--surface-2` | `#F7F9FC` `#FFFFFF` `#F8FAFC` | Page, cards, quiet fills |
| Ink scale | `--ink` `--ink-2` `--ink-3` | `#111827` `#475569` `#526176` | Body, secondary, support text (never faint) |
| Lines | `--line` `--line-2` `--line-strong` | `#E2E8F0` `#EDF1F6` `#73829A` | Separators (decorative) · input borders (meaningful) |
| Focus | `--focus` | `#1763DC` | 3 px `:focus-visible` outline |
| Success | `--success` / `-soft` | `#147447` / `#E4F5EC` | Done, approved |
| Caution | `--caution` / `-soft` | `#8A5700` / `#FFF4DA` | Check, missing, unusual value |
| Critical | `--critical` / `-soft` | `#B42318` / `#FDECEA` | Urgent, danger signs, destructive, recording stop. **Never** ordinary listening |
| Info | `--info` / `-soft` | `#1559A3` / `#E6F0FB` | Notices, doctor avatar |
| AI draft provenance | `--ai` / `--ai-soft` (= violet) | `#5B45A6` / `#EFEBFA` | "AI draft" and "patient-reported" source tags, desk avatar |

**Doctor identity colours** (`src/clinic.js DOC_COLORS`, seed) are deliberately *not* the brand colour. For example, Dr. Rao stays teal `#076B66`. They always appear together with the doctor's name or initials, never alone.

### Contrast (WCAG 2.x relative luminance, computed 28 Nov 2026)

| Pair | Ratio | Target |
|---|---|---|
| primary on white | 5.45:1 | ≥ 4.5 ✓ |
| white on primary-hover | 6.90:1 | ✓ |
| primary-ink on primary-soft | 7.81:1 | ✓ |
| ink on canvas | 16.82:1 | ✓ |
| ink-2 on canvas | 7.18:1 | ✓ |
| ink-3 on white / canvas | 6.31 / 5.98:1 | ✓ |
| line-strong (input border) on white | 3.90:1 | ≥ 3 non-text ✓ |
| line (decorative) on white | 1.23:1 | decorative only, never the only boundary of a control |
| success / caution / critical / info / AI on their soft fills | 5.13 / 5.58 / 5.75 / 6.09 / 6.30:1 | ✓ |
| white on desk avatar (violet) / doctor avatar (info) | 7.38 / 7.02:1 | ✓ |
| white icon on kiosk speaking orb (mid-stop `#1E88D6`) | 3.79:1 | ≥ 3 graphics ✓ (the orb carries an icon; the label sits outside it) |

These ratios are computed from tokens. Rendered checks on real devices and at 200% zoom are **still to do** (see PILOT_GATES).

## 2. Scales (added; migration is incremental)

- **Type:** `--fs-12 … --fs-32`.
  - Staff base: 15 px.
  - Patient: 17 px.
  - Kiosk prompts: `clamp(28px, 3.6vw, 40px)`.
  - Tabular figures: `.num` / `.tabular`.
  - Fonts: Inter plus Noto Sans Telugu, Devanagari and Kannada.
- **Spacing:** `--sp-1 … --sp-12` (4, 8, 12, 16, 24, 32, 40, 48).
- **Radius:** `--radius-s` 8, `--radius` 12, `--radius-l` 16, `--radius-xl` 24, `--radius-pill`.
- **Elevation:** `--shadow-1/2/3` (slate-tinted).
- **Layers:** `--z-sticky` 20, `--z-nav` 30, `--z-drawer` 40, `--z-modal` 50, `--z-toast` 60.
- **Motion:**
  - `--dur-fast` 100 ms, `--dur` 180 ms, `--dur-slow` 320 ms, with `--ease`.
  - `prefers-reduced-motion` disables animation (in `base.css`).
- **Recount on this branch:**
  - 54 distinct hex literals outside `base.css`. The audit found 66; the teal family is gone.
  - 245 inline `style=` attributes (the audit found 243).
  - 27 distinct font sizes (the audit found 33).
  - Moving these onto the scales is listed as deferred work.

## 3. Voice state language (shared across the kiosk, the staff command bar and patient Ask)

| State | Visual | Text cue |
|---|---|---|
| Ready / idle | Brand blue orb or mic button | "Tap and speak" / "Speak to Bharat Doctor" |
| Listening | Deep blue plus a live level ring (`--lv`) | "Listening…" plus a *What I heard* caption |
| Understanding | Indigo, slow breathe | "One moment…" |
| Speaking | Sky blue plus halo | Reply text on screen |
| Unavailable (no key, or provider paused) | Keyboard icon, "Ask / Type a task" | "Type your request. Press Enter to send." |
| Recording a consultation | Separate mode: red dot, timer, Pause / Stop | Consent first; "Audio is not stored" |
| Urgent | Critical red banner, no playful motion | Fixed, reviewed safety copy |

## 4. Brand assets

- **No final Bharat Doctor wordmark file is in the repository.** The product uses a text wordmark, "Bharat Doctor", set in Inter 700/800.
- The existing neutral square icon (`public/icons/icon.svg`) was recoloured blue. No new symbol was invented.
- **Integration point:** when the approved wordmark is supplied, place it at `public/brand/wordmark.svg` and swap the text in:
  - the `public/index.html` header
  - the `.k-powered` line in `kiosk.js`
  - the rail `Powered by` line in `staff.js`
  - the print footer
- Clinic branding stays primary on clinic-facing surfaces: the clinic name, plus the uploaded logo or accessible initials as fallback. Bharat Doctor appears as "Powered by".
