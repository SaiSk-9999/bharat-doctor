# Screenshot index

Captured on 28 Nov 2026 by `design-audit/tools/capture.mjs`. Each run started an isolated server on a temporary data folder with the **fictional seed** (Rao Family Clinic, fictional patients and phone numbers). It used headless Chrome with a fake camera and microphone. Real patient data and real credentials were never used; the PINs are the seed’s demo PINs.

- **Widths:** 1440 (desktop), 768 (tablet or kiosk), 375 (phone). The kiosk is designed for tablets, so it is shot mostly at 768.
- **Voice states:** they use Chrome’s fake microphone (a tone, not speech). Listening, thinking and speaking are real UI states; transcripts in the recording screens come from typed role-play text sent to the same API.
- **11-fallback-no-keys:** run with `NO_KEYS=1`, with no Sarvam or LLM key, to show the degraded paths.
- **Recapture:** `node design-audit/tools/capture.mjs` (add `ONLY=desk,doctor` to pick sections, or `NO_KEYS=1 ONLY=nokeys`).

| File | Width | State | Note |
|---|---|---|---|
| [01-landing/landing-1440.png](01-landing/landing-1440.png) | 1440 | Landing: three doors (staff, kiosk, patient app) |  |
| [01-landing/landing-375.png](01-landing/landing-375.png) | 375 | Landing: phone |  |
| [01-landing/landing-768.png](01-landing/landing-768.png) | 768 | Landing: tablet |  |
| [02-staff-signin/signin-1440.png](02-staff-signin/signin-1440.png) | 1440 | Staff sign-in: who is signing in |  |
| [02-staff-signin/signin-375.png](02-staff-signin/signin-375.png) | 375 | Staff sign-in: who is signing in |  |
| [02-staff-signin/signin-pin-1440.png](02-staff-signin/signin-pin-1440.png) | 1440 | Staff PIN pad after choosing Swathi (front desk) |  |
| [02-staff-signin/signin-wrong-pin-1440.png](02-staff-signin/signin-wrong-pin-1440.png) | 1440 | Error state: wrong PIN |  |
| [03-desk/calendar-day-1440.png](03-desk/calendar-day-1440.png) | 1440 | Calendar, day view, one column per doctor |  |
| [03-desk/calendar-day-375.png](03-desk/calendar-day-375.png) | 375 | Calendar, day view, one column per doctor |  |
| [03-desk/calendar-day-768.png](03-desk/calendar-day-768.png) | 768 | Calendar, day view, one column per doctor |  |
| [03-desk/calendar-week-1440.png](03-desk/calendar-week-1440.png) | 1440 | Calendar, week view |  |
| [03-desk/call-list-1440.png](03-desk/call-list-1440.png) | 1440 | Call list (patients without the app) |  |
| [03-desk/export-1440.png](03-desk/export-1440.png) | 1440 | Export |  |
| [03-desk/opd-command-center-1440.png](03-desk/opd-command-center-1440.png) | 1440 | Desk home: OPD Command Center (lanes Expected → Done) |  |
| [03-desk/opd-command-center-375.png](03-desk/opd-command-center-375.png) | 375 | Desk home: OPD Command Center (lanes Expected → Done) | Full-page capture: the sticky bottom nav appears mid-image (capture artefact). |
| [03-desk/opd-command-center-768.png](03-desk/opd-command-center-768.png) | 768 | Desk home: OPD Command Center (lanes Expected → Done) |  |
| [03-desk/queue-1440.png](03-desk/queue-1440.png) | 1440 | Queue with honest wait estimates |  |
| [03-desk/queue-375.png](03-desk/queue-375.png) | 375 | Queue with honest wait estimates |  |
| [03-desk/registration-drawer-1440.png](03-desk/registration-drawer-1440.png) | 1440 | New registration drawer (voice panel + typed fields) |  |
| [03-desk/registration-drawer-375.png](03-desk/registration-drawer-375.png) | 375 | New registration drawer (voice panel + typed fields) |  |
| [03-desk/urgent-alert-banner-1440.png](03-desk/urgent-alert-banner-1440.png) | 1440 | Desk: critical urgent alert banner after kiosk danger sign |  |
| [03-desk/vitals-mode-1440.png](03-desk/vitals-mode-1440.png) | 1440 | Vitals Mode: next patient selected, voice line + 4 fields |  |
| [03-desk/vitals-mode-375.png](03-desk/vitals-mode-375.png) | 375 | Vitals Mode: next patient selected, voice line + 4 fields |  |
| [04-reschedule/calendar-after-block-1440.png](04-reschedule/calendar-after-block-1440.png) | 1440 | After block: 3 patients moved in order; alert banner |  |
| [04-reschedule/calendar-after-block-375.png](04-reschedule/calendar-after-block-375.png) | 375 | After block, mobile |  |
| [04-reschedule/calendar-before-block-1440.png](04-reschedule/calendar-before-block-1440.png) | 1440 | Calendar 2026-11-30 before blocking Dr. Rao 18:00–19:00 |  |
| [05-voice-command/after-listening-1440.png](05-voice-command/after-listening-1440.png) | 1440 | After listening: processing/result with fake (non-speech) audio | Fake-device audio, so the result is a no-speech outcome. |
| [05-voice-command/answer-read-only-1440.png](05-voice-command/answer-read-only-1440.png) | 1440 | Read-only answer |  |
| [05-voice-command/clarify-or-answer-1440.png](05-voice-command/clarify-or-answer-1440.png) | 1440 | Clarification / navigation answer |  |
| [05-voice-command/listening-1440.png](05-voice-command/listening-1440.png) | 1440 | Listening state (fake microphone input) | The microphone is Chrome’s fake device (a tone), not speech. |
| [05-voice-command/panel-open-1440.png](05-voice-command/panel-open-1440.png) | 1440 | Speak to Bharat Doctor: panel with suggestions |  |
| [05-voice-command/panel-open-375.png](05-voice-command/panel-open-375.png) | 375 | Command panel, mobile |  |
| [05-voice-command/preview-change-1440.png](05-voice-command/preview-change-1440.png) | 1440 | Change preview: confirm by tap or spoken yes (awaiting state) |  |
| [05-voice-command/refused-approval-1440.png](05-voice-command/refused-approval-1440.png) | 1440 | Voice approval refused (safety rule) |  |
| [06-doctor/consult-glance-1440.png](06-doctor/consult-glance-1440.png) | 1440 | Doctor workspace: queue, identity bar, 10-second glance, Rx panel |  |
| [06-doctor/consult-glance-375.png](06-doctor/consult-glance-375.png) | 375 | Doctor workspace: queue, identity bar, 10-second glance, Rx panel |  |
| [06-doctor/consult-glance-768.png](06-doctor/consult-glance-768.png) | 768 | Doctor workspace: queue, identity bar, 10-second glance, Rx panel |  |
| [06-doctor/consult-history-trends-1440.png](06-doctor/consult-history-trends-1440.png) | 1440 | Since last visit: trends, timeline, uploads (scrolled) |  |
| [06-doctor/recording-consent-1440.png](06-doctor/recording-consent-1440.png) | 1440 | Consultation recording: consent gate |  |
| [06-doctor/recording-consent-ticked-1440.png](06-doctor/recording-consent-ticked-1440.png) | 1440 | Consent ticked: Start recording enabled |  |
| [06-doctor/recording-draft-review-1440.png](06-doctor/recording-draft-review-1440.png) | 1440 | Generated draft for review: source tags, evidence, Not stated | Full-page capture: the sticky rail and topbar are drawn mid-image. This is a capture artefact, not a layout bug. |
| [06-doctor/recording-live-1440.png](06-doctor/recording-live-1440.png) | 1440 | Recording live (fake microphone): red dot, timer, pause/stop |  |
| [06-doctor/recording-paused-1440.png](06-doctor/recording-paused-1440.png) | 1440 | Recording paused |  |
| [06-doctor/recording-stopped-ready-to-generate-1440.png](06-doctor/recording-stopped-ready-to-generate-1440.png) | 1440 | Stopped: Save & generate draft |  |
| [06-doctor/rx-approved-voice-note-1440.png](06-doctor/rx-approved-voice-note-1440.png) | 1440 | Approved v1: shared, voice note status/player for the desk | Recaptured after the label fix (was "Save &amp;amp; generate draft"). |
| [06-doctor/rx-draft-unsure-1440.png](06-doctor/rx-draft-unsure-1440.png) | 1440 | Rx draft: copied + dictated item with missing fields highlighted; approval blocked |  |
| [06-doctor/rx-ready-to-approve-1440.png](06-doctor/rx-ready-to-approve-1440.png) | 1440 | Rx complete: Approve & share enabled |  |
| [07-owner/audit-log-1440.png](07-owner/audit-log-1440.png) | 1440 | Audit log |  |
| [07-owner/setup-clinic-1440.png](07-owner/setup-clinic-1440.png) | 1440 | Clinic setup |  |
| [07-owner/setup-doctors-1440.png](07-owner/setup-doctors-1440.png) | 1440 | Clinic setup: doctors & timings |  |
| [07-owner/today-dashboard-1440.png](07-owner/today-dashboard-1440.png) | 1440 | Owner: Today dashboard (KPIs, doctor strips, effort saved) | Full-page capture: the rail stops at 900px (capture artefact). |
| [07-owner/today-dashboard-375.png](07-owner/today-dashboard-375.png) | 375 | Owner: Today dashboard (KPIs, doctor strips, effort saved) |  |
| [07-owner/today-dashboard-768.png](07-owner/today-dashboard-768.png) | 768 | Owner: Today dashboard (KPIs, doctor strips, effort saved) |  |
| [08-kiosk/booked-qr-1440.png](08-kiosk/booked-qr-1440.png) | 1440 | Booked screen, landscape |  |
| [08-kiosk/booked-qr-768.png](08-kiosk/booked-qr-768.png) | 768 | Booked: token + one-time QR (10 min) |  |
| [08-kiosk/locked-768.png](08-kiosk/locked-768.png) | 768 | Kiosk locked (staff PIN to set up) |  |
| [08-kiosk/talk-consent-speaking-768.png](08-kiosk/talk-consent-speaking-768.png) | 768 | Kiosk conversation, consent step: orb speaking |  |
| [08-kiosk/talk-consent-thinking-768.png](08-kiosk/talk-consent-thinking-768.png) | 768 | Kiosk conversation, consent step: orb thinking |  |
| [08-kiosk/talk-next-step-375.png](08-kiosk/talk-next-step-375.png) | 375 | Same step at 375px |  |
| [08-kiosk/talk-next-step-768.png](08-kiosk/talk-next-step-768.png) | 768 | Following step |  |
| [08-kiosk/talk-phone-768.png](08-kiosk/talk-phone-768.png) | 768 | Phone number step |  |
| [08-kiosk/talk-phone-confirm-768.png](08-kiosk/talk-phone-confirm-768.png) | 768 | Number read-back: spoken yes or tap (small orb keeps listening) | Named for the read-back step, but it shows the step after it: a keypad-entered number skips the spoken read-back. Behaviour, not a capture error. |
| [08-kiosk/talk-phone-keypad-768.png](08-kiosk/talk-phone-keypad-768.png) | 768 | Phone keypad (private typing) |  |
| [08-kiosk/talk-returning-patient-768.png](08-kiosk/talk-returning-patient-768.png) | 768 | Returning patient recognised (next step) |  |
| [08-kiosk/typed-form-768.png](08-kiosk/typed-form-768.png) | 768 | Typed alternative form |  |
| [08-kiosk/urgent-375.png](08-kiosk/urgent-375.png) | 375 | Emergency screen, mobile |  |
| [08-kiosk/urgent-768.png](08-kiosk/urgent-768.png) | 768 | Danger sign: emergency screen (fixed 108 line, staff alerted) |  |
| [08-kiosk/welcome-1440.png](08-kiosk/welcome-1440.png) | 1440 | Kiosk welcome: invitation in 4 languages + Tap and speak orb |  |
| [08-kiosk/welcome-375.png](08-kiosk/welcome-375.png) | 375 | Kiosk welcome: invitation in 4 languages + Tap and speak orb |  |
| [08-kiosk/welcome-768.png](08-kiosk/welcome-768.png) | 768 | Kiosk welcome: invitation in 4 languages + Tap and speak orb |  |
| [08-kiosk/welcome-telugu-768.png](08-kiosk/welcome-telugu-768.png) | 768 | Kiosk welcome in Telugu |  |
| [09-patient/ask-sheet-375.png](09-patient/ask-sheet-375.png) | 375 | Ask sheet (voice question to own records) |  |
| [09-patient/first-pin-setup-telugu-375.png](09-patient/first-pin-setup-telugu-375.png) | 375 | First use: set family PIN (Telugu) |  |
| [09-patient/login-1440.png](09-patient/login-1440.png) | 1440 | Patient sign-in (phone + PIN) |  |
| [09-patient/login-375.png](09-patient/login-375.png) | 375 | Patient sign-in (phone + PIN) |  |
| [09-patient/login-error-375.png](09-patient/login-error-375.png) | 375 | Error state: wrong PIN |  |
| [09-patient/medicines-375.png](09-patient/medicines-375.png) | 375 | Medicines: morning/afternoon/night, Taken, running out |  |
| [09-patient/medicines-telugu-375.png](09-patient/medicines-telugu-375.png) | 375 | Medicines in Telugu |  |
| [09-patient/notices-375.png](09-patient/notices-375.png) | 375 | Notices |  |
| [09-patient/player-playing-375.png](09-patient/player-playing-375.png) | 375 | Player playing: progress, replay, speed |  |
| [09-patient/player-preparing-or-loading-375.png](09-patient/player-preparing-or-loading-375.png) | 375 | Player right after tapping Listen |  |
| [09-patient/today-token-1440.png](09-patient/today-token-1440.png) | 1440 | Today: token hero, queue position, doctor status |  |
| [09-patient/today-token-375.png](09-patient/today-token-375.png) | 375 | Today: token hero, queue position, doctor status |  |
| [09-patient/today-token-768.png](09-patient/today-token-768.png) | 768 | Today: token hero, queue position, doctor status |  |
| [09-patient/visits-player-375.png](09-patient/visits-player-375.png) | 375 | Visits: prescription + Listen player + caption |  |
| [09-patient/visits-telugu-375.png](09-patient/visits-telugu-375.png) | 375 | Visits in Telugu (script rendering) |  |
| [09-patient/visits-telugu-768.png](09-patient/visits-telugu-768.png) | 768 | Visits at tablet width |  |
| [09-patient/who-picker-375.png](09-patient/who-picker-375.png) | 375 | Family phone: whose details? |  |
| [10-print/prescription-a4-1440.png](10-print/prescription-a4-1440.png) | 1440 | Printable A4 prescription | Recaptured after the fix (print.css added). Before the fix this page was unstyled. |
| [10-print/prescription-375.png](10-print/prescription-375.png) | 375 | Prescription page on a phone | After the print.css fix |
| [10-print/token-slip-1440.png](10-print/token-slip-1440.png) | 1440 | Printable token slip with QR (desk) | After the print.css fix; fictional PIN |
| [10-print/prescription-a4-print.pdf](10-print/prescription-a4-print.pdf) | A4 | The printed output (print media, PDF) | One page |
| [11-fallback-no-keys/command-typing-only-1440.png](11-fallback-no-keys/command-typing-only-1440.png) | 1440 | No key: command panel typing only |  |
| [11-fallback-no-keys/consult-no-voice-1440.png](11-fallback-no-keys/consult-no-voice-1440.png) | 1440 | No key: consult without Dictate / recording |  |
| [11-fallback-no-keys/kiosk-welcome-typed-only-768.png](11-fallback-no-keys/kiosk-welcome-typed-only-768.png) | 768 | No speech key: kiosk typed-only welcome + demo button |  |
| [11-fallback-no-keys/patient-player-device-voice-375.png](11-fallback-no-keys/patient-player-device-voice-375.png) | 375 | No key: tapping Listen → device voice fallback / message |  |
| [11-fallback-no-keys/patient-player-unavailable-375.png](11-fallback-no-keys/patient-player-unavailable-375.png) | 375 | No key: talking prescription unavailable state |  |
