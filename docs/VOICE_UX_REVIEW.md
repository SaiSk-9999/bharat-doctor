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


## Role-navigation and pilot allowance iteration

- Desktop sidebar exposes all existing permitted destinations. Bharat Doctor is the first dedicated action; it opens on top of the current workspace (so consultation/patient context is retained) and starts the mic when voice is available. Mobile has a visible assistant shortcut and full tools menu. Patient retains all four manual tabs, with a persistent one-tap assistant centered in the bottom navigation. No new cross-role privileges.
- Assistant responses can continue listening after successful spoken replies; patient booking now supports selection by ordinal followed by explicit yes/no confirmation. The existing server validates real availability, tenant, identity and duplicate bookings. Unknown or mixed confirmations never book. Urgent signals use existing escalation. Clinician Rx approval remains explicit; supported intent coverage still varies by role.
- Founder-only credit allocation/top-up in the existing founder screen, and owner-only request top-up. The balance is persistent per clinic (nullable = legacy/unmetered demo). One credit is reserved before each speech-to-text call and refunded on provider failure. Completed provider calls debit one credit; this is a pilot speech-turn allowance, NOT patient visits, payment, or provider cost accounting. Allocate credits explicitly before enabling metered pilots. Owner can see balance and request a manual grant; no checkout or paid subscription is wired. Record access, manual registration, book/revisit, vitals, billing and approval routes stay available.
- At zero, assistant entry remains accessible but new commands/voice uploads are refused server-side. Existing reviewed user confirmation remains possible by button; patient-facing text is non-commercial. Keyless unmetered demo still supports typed/rules fallback. Provider-side caps are separate. Existing records and browser/readable prescription playback do not require a clinic assistant balance.
- Validation: 150 tests passed (2 PostgreSQL tests skipped); keyless core HTTP OPD journey passed against an isolated SQLite instance. Added atomic balance, failed-provider refund, cross-clinic and role authorization, manual continuity, and explicit multilingual spoken choice regressions. Visual browser/device and actual microphone/provider speech still need review (no working browser binary in this environment). No live deployment/merge or changes to RC1; draft review branch only.
