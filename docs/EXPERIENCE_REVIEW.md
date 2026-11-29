# Bharat Doctor 5.0 — experience review

Isolated UI candidate, built on the voice-UX branch. This changes presentation and navigation hierarchy, not the existing clinical authorization or booking, billing and prescription rules.

- Patient: greeting, prominent assistant, visit and care cards, persistent assistant access from navigation, localized labels.
- Staff/doctor/owner: visible role-authorized navigation, dedicated Bharat Doctor entry, consistent assistant stage, stronger workspace hierarchy and compact operational cards.
- Kiosk: shared voice identity and larger, calmer visual treatment.
- Landing: clinic audience, pilot registration and demo remain; illustrative journey makes the workflow understandable.
- PWA: shell version bumped, revised stylesheet precached, manifest colors synchronized. Provider access and manual fallback are unchanged.

## Review checklist

Check the actual rendered app on a desktop and a phone before merging. Use fictional records.

1. From patient home, reach the assistant in one tap; also reach it from Appointments, Care, Records. Try voice with consent, no-key typed fallback, and an exhausted-credit scenario.
2. Book and revisit manually, inspect visit information and approved prescriptions, and check installation guidance.
3. Sign in as front desk, doctor, and owner separately. Check all authorized tools are visible on desktop; on small screens all tools are reachable from the menu.
4. Open Bharat Doctor for each role. Check the listening, speaking, clarification, confirmation and failure states. Prescription approval remains clinician-controlled.
5. Check kiosk language switching, token and QR presentation, manual fallback, and keyboard accessibility.
6. Check the landing page, demo links, and pilot registration without exposing real patient information.
7. Check long translated labels, visible focus, no clipped controls at 375px width, and no obscured action buttons at desktop and mobile widths.

Automated regression testing is not a substitute for a visual or real-device review. This branch is not a production release and does not alter the frozen hackathon tag.
