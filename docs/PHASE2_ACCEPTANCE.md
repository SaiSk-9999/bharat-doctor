# Bharat Doctor Phase 2 acceptance

December 13, 2026 · Local candidate on `original-product-uplift`

- [Original Round 2 reference](http://localhost:31995/) at `92af7331b7d5e68048c42427c3d77d9a80513456`.
- [Phase 2 home](http://127.0.0.1:31997/), [evaluator roles](http://127.0.0.1:31997/try), and [Dr. Keshav patient demo](http://127.0.0.1:31997/play?role=patient).
- Fictional staff sign-in uses the visible demo PINs. Rao is 1111, Fatima is 2222, Kiran is 3333 and reception is 4444. The Founder console requires its existing private key.

## Acceptance checklist

| Area | Status and evidence |
|---|---|
| Appointment intent and correction | Passed. Appointment requests use explicit doctor/visit intent and temporal cues before model classification. Booking corrections retain the relevant doctor and date, replace the offer and retire the old preview. Genuine prescription requests keep their own intent. Covered alternate English and Indic-language requests, fresh threads and requests after a completed booking. |
| Patient call with a physical microphone | Founder confirmed that each reply played, listening resumed without extra taps, and the evening booking appeared in the patient dashboard. |
| Live generated booking speech | All five turns used Sarvam STT and TTS. The 09:10 preview was superseded by evening options. Confirming the 16:00 replacement created a receipt and the dashboard endpoint returned the matching booked visit. Audio bytes became available in 2.14–3.06 seconds across the five measured turns. Timing starts when the WAV request is sent and excludes endpointing, capture and playback startup. |
| Voice presentation | The original Bharat Doctor sidebar, command trigger and patient Tap to speak entry lead to the branded modal. The default contains the original orb, state, controls and contextual cards. Type and History are secondary. Browser replay entered Speaking and returned to Ready. Reception browser displayed the correct scoped live queue result. |
| Voice safeguards | Live generated Kannada reception input, Hindi owner input, Telugu evaluator kiosk input and English Founder input all returned provider audio and operational answers or previews. A generated clinician request was transcribed with the wrong surname and asked for the patient token before exposing vitals. A spoken token uses the existing digit vocabulary and must identify exactly one eligible visit. Ambiguous token alternatives require clarification. A new generated request for “token two” returned the correct vitals and Sarvam audio. |
| Clinical approvals | The draft keeps the complete medicine name and explicit directions. Undictated instructions remain unspecified. Regression checks cover corrections, exact approved contents, patient access only after approval, clinician role and assignment, and explicit manual approval. |
| Billing | The same request cannot add another payment. Pending amounts reserve balance, repeated verification is idempotent, and verified collections exclude pending entries. Separate legitimate payments remain possible. Covered by regression. |
| Founder and setup | Key-authenticated lead review and operational guidance use the same component. Provisioning stays in the authorized Founder form and requires review. The first owner must change the issued PIN. Clinic Setup shows readiness from the saved schedules, staff and patient sign-in configuration. |
| Sahayak | Shares the branded voice controls and existing session-scoped intake. Native check-in controls and typed fallback remain. Generated voice verified the fictional evaluator preview. Physical testing of the actual kiosk remains open. |
| Evaluator and QR | Six isolated role entries have role dashboards. Browser verified a booked visit, an opaque arrival QR, and an independently rendered owner ledger. Automated checks cover foreign access, arrival and replay rules. The arrival QR conveys no patient login authorization. |
| Onboarding and installation | Help & Learn is available from the role screens. The lightweight guide saves preference and progress without patient details and opens isolated practice. The original optional PWA path provides Android and iPhone instructions and caches public shell assets only. Device installation remains untested. |
| Restart and storage | Browser confirmed the booked visit and conversation persisted after a process restart. Candidate and original run on separate loopback ports with separate SQLite databases. |
| Remaining verification | Physical voice on staff, Founder and kiosk, mobile device installation, and broader multilingual variability beyond the sampled utterances. Two PostgreSQL-dependent regressions remain skipped in the local SQLite run. |

## Local startup and evidence

The app can be restarted from the Phase 2 bundle directory with `node --disable-warning=ExperimentalWarning start.mjs`. The launcher uses the bundle’s `source/` and private `data/` directories, binds loopback port 31997, and reads only the existing provider and Founder settings from the private local configuration. It does not connect to the external lead or report databases. Run `npm test` from `source/` with permission for disposable loopback servers.

The parent bundle directory contains `final-regression.log`, `consolidated-conversation.log` `live-voice-roles.log`, and `live-voice-doctor-recovery.log`. All live test records were fictional. No credentials belong in the source checkout or QA logs.

**Acceptance** · Ready for the local fictional demo. Physical acceptance across every role and public deployment remain separate.
