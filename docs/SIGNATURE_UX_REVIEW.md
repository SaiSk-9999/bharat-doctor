# Bharat Doctor — signature experience review

Review branch: `v5-signature-ux`, based on `v5-experience-review`. No production deployment or changes to `main` are included.

## Product identity

The existing approved blue symbol and dark Bharat Doctor wordmark from the pitch deck are preserved (not replaced with a new logo). The original artwork is provided in transparent PNG variants for the full lockup and symbol. It replaces the legacy placeholder on the landing page, staff entry and navigation, patient entry and home, kiosk welcome, voice assistant, and founder page. Clinic names and customer-provided clinic logos remain independent of the product brand. Browser tabs, PWA install icons and notification icons share the same identity; the public service-worker shell version has been advanced.

## Design changes

- Voice assistant: prominently available across roles; dedicated voice stage, real listening/speaking states, and a distinct area for results and action previews. One-tap initiation where speech is configured, with typing when unavailable, and manual workflows retained when credits run out.
- Owner: four primary outcome measurements with secondary operational counts, keeping day-end reconciliation and permitted tools accessible. Collection amounts come from verified payment records.
- Front desk: more clearly grouped OPD and quick actions; the existing registration, patient search, scheduling, queue, vitals and billing tools remain.
- Doctor: clearer patient and consultation context; clinical content still requires assigned-clinician review and approval.
- Patient: explicit greeting, branded assistant, and direct booking/records/medicines shortcuts, plus persistent Ask navigation and manual booking.
- Kiosk: multilingual entry, original brand mark and large start control.
- Landing: original brand artwork, concise care journey and registration CTA; demo access retained through the check-in QR and existing README instructions; no pricing added. The landing page no longer repeats a telephone-shaped demo fixture. Kiosk interaction code remains unchanged.

## Verification and boundaries

- Node regression suite: 154 total, 152 passed, zero failed, two PostgreSQL integration tests skipped (no PostgreSQL instance configured for this UI review).
- New regression tests validate all entry-page favicons, manifest icons and dimensions, and public shell asset inclusion.
- Fresh fictional SQLite instance: all five entry pages, both logo assets, PNG install icons, shared voice module, stylesheet, manifests and service worker returned HTTP 200. Owner, desk, doctor and patient authentication succeeded; kiosk unlock succeeded. Owner overview and billing endpoints responded successfully.
- Chromium executable is unavailable in the current runner, so visual rendering and physical-device or live voice-provider acceptance were not verified here. Do not interpret these tests as production readiness.
- Existing clinical, payment, tenant and credit logic is not replaced by this review. No real patient data, credentials or provider calls were used.

## Local preview

From an existing clone:

```sh
git fetch origin
git switch --track origin/v5-signature-ux
docker compose -p bd-signature-ux run --build --rm -p 3004:3000 app
```

Open http://localhost:3004, /staff, /app, or /kiosk. The separate Compose project and port preserve earlier previews. Existing locally configured provider keys remain local; a no-key run uses the supported fallbacks.
