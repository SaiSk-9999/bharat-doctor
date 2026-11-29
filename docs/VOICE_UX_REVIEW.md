# 5.0 Voice UX review (separate branch)

Based on immutable hackathon RC1 `561baf0`. This is a limited interface correction, not a production promotion or a new release tag.

- Doctor, desk and owner homes have a clear role-aware Bharat Doctor assistant card. The compact assistant action remains available from other views. With a configured speech service, tapping it directly starts listening; without one, the supported typed path is clearly identified.
- Staff share one voice-shaped dialog: primary orb, listening/working/speaking feedback, role-specific examples, secondary keyboard input and the existing result/preview cards. A spoken request gets a concise device-spoken response where available; the existing server confirmation and clinician-only prescription approval gates remain. The microphone reopens for eligible spoken clarifications after the reply.
- Patient Home and other views have a consistent assistant entry; the assistant starts listening on tap when speech is available. Existing localized questions, approved-record replies, visit proposals, and explicit booking confirmation stay. Full free-form spoken slot selection/confirmation is not added by this change.
- Kiosk keeps its accessible large voice orb and adds prominent Bharat Doctor identity.
- A mic permission request resolving after a session was released now stops the late stream. Patient shell cache version is updated. The offline shell includes the new CSS.

## Validation

- Node regression suite: 147 passed; 2 PostgreSQL integration tests skipped because no isolated PostgreSQL connection was configured. Includes a new pending-microphone-permission cancellation regression.
- HTTP keyless fictional core OPD acceptance against an isolated Node instance: passed the existing release-gate script (signup, booking, single-use QR, vitals, role rules, clinical consent, draft, authorised approval, readable prescription, payment verification, revisit). The new CSS was served successfully.
- JS syntax checks and `git diff --check` pass.
- Visual and gesture-based QA pending: this environment has no working Chromium executable. Real Sarvam speech credentials, browser/device microphone, speaker and native-language validation also remain pending. This branch does not certify hosted or live-speech readiness. Keep RC1 and main untouched until the review passes.
