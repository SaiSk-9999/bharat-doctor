# Screen audit: before and after

- **Before:** `design-audit/screenshots/` (96 captures, teal 2.x, same capture script).
- **After:** `docs/uplift/screenshots-after/` (94 captures on branch `uplift/3.0`; the index is in `_index-*.json`).

Both sets were captured headless on a fresh fictional seed. The fake microphone produces a tone: listening and processing states render, but no speech result in these images is real.

## Before → after pairs worth comparing

| Screen | Before | After | What changed |
|---|---|---|---|
| Staff sign-in 1440 | `design-audit/screenshots/02-staff-signin/signin-1440.png` | `screenshots-after/02-staff-signin/signin-1440.png` | Full teal panel replaced by a white-first layout; consistent role avatars; demo PINs only in demo mode |
| Kiosk welcome 768 | `…/08-kiosk/welcome-768.png` | `screenshots-after/08-kiosk/welcome-768.png` | Blue identity; listening, thinking and speaking colours now distinct |
| Kiosk voice states | `…/08-kiosk/talk-consent-{listening,thinking,speaking}-768.png` | same names in `screenshots-after` | Thinking moved from teal to indigo; speaking to sky blue |
| OPD Command Center | `…/03-desk/opd-command-center-1440.png` | `screenshots-after/03-desk/opd-command-center-1440.png` | Blue tokens; badge for status `vitals` reads "Ready for doctor" |
| Doctor glance | `…/06-doctor/consult-glance-1440.png` | `screenshots-after/06-doctor/consult-glance-1440.png` | No more "Vitals done" next to "Not taken yet" |
| Voice approval refused | `…/05-voice-command/refused-approval-1440.png` | `screenshots-after/05-voice-command/refused-approval-1440.png` | Safety rule unchanged; restyled |
| Patient visit + player 375 | `…/09-patient/visits-player-375.png` | `screenshots-after/09-patient/visits-player-375.png` | Print / PDF no longer under the floating Ask button |
| Patient today 375 | `…/09-patient/today-token-375.png` | `screenshots-after/09-patient/today-token-375.png` | Blue hero card |
| Typed-only fallback | `…/11-fallback-no-keys/*` | `screenshots-after/11-fallback-no-keys/*` | Unchanged behaviour; restyled |

## Known capture caveats

- `06-doctor/rx-ready-to-approve-1440.png` and some doctor shots can catch a loading skeleton, because the capture waits a fixed time. In the browser, the same route rendered fully: the consult API answered in 2–3 ms. That's capture timing, **not** a broken route.
- The capture ran after clinic hours, so the calendar day view shows elapsed slots.
- Captures at 768 px exist for the key screens only. A full 375/768/1440 matrix for every route, 200% zoom and real-device captures is **not done** (pilot gate G5/G7).
- The audit tool now accepts `OUT_DIR`, and opens the command panel by clicking the trigger, because the synthetic `/` keydown proved flaky. A real `/` key press was verified in the browser.
