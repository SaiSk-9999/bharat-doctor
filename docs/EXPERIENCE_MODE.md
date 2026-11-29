# Bharat Doctor 5.0 — guided fictional experience

This review branch is separate from main, the frozen hackathon release and the existing Render service. The guided workspace uses actual appointment, patient, vitals, schedule, prescription and billing engines; it is not a slide tour. Homepage example cards are illustrative, while the guided journey is driven by records.

## Review locally
From a fresh checkout, run exactly `docker compose up` (the existing Dockerfile and offline npm cache remain in place). Open `http://localhost:3000/experience`. Alternatively, keep existing apps on 3000–3004 and run `docker compose run --build --rm -p 3006:3000 app`, then open `http://localhost:3006/`. Localhost QR links are reachable on that same computer, not from another phone. A separate reachable HTTPS host is needed for physical-device QR and microphone evaluation.

1. Start a fictional session. Use the sample command (or speak/type), then confirm booking; check the real token and open the patient app.
2. Switch to the desk. Find Asha, confirm arrival and vitals. Ask about a 30-minute delay; inspect the preview and confirm. Inspect the updated patient appointment. Optionally register another fictional patient.
3. Become the assigned clinician. Dictate the sample fictional prescription or start a manual draft. Review and edit each field, check the explicit review checkbox and approve. No real medical data or unsupervised treatment.
4. Ask the owner for the OPD or waiting count; issue a fictional bill, record cash, verify cash explicitly and inspect collection metrics. No money moves; an unverified record is excluded.
5. Return to the patient. Read the approved instructions and confirm a return appointment. The completion screen reports the actual milestones rather than assumed time or money saved.

## Isolation and limitations
- Demo mode only. A server-side random expiring cookie, hashed at rest, points to one disposable synthetic clinic. QR only authorizes the patient's session, not staff or owner roles. No real staff account is granted. Sessions expire after two hours; bounded provisioning, IP rate and turn limits apply. Cleanup only targets marked expired fictional tenants after a grace period.
- English guided intent set; supports the sample scripts and some variants, not arbitrary natural-language actions or demonstrated multilingual voice accuracy. Voice is optional: browser speech recognition and speech synthesis depend on the browser/device. Text and example commands are available without keys. Paid provider STT is off by default for public evaluation. For a limited, controlled test only, set `EXPERIENCE_LIVE_VOICE=1` with the configured Sarvam key and provider limits; never publish a key. The guided demo has a small per-tenant allowance when opted in.
- PWA installation is optional. Android install prompts depend on browser support; iPhone instructions use Safari Add to Home Screen. Real uploads are blocked for disposable experience guests.
- A rehearsal late at night may be dated tomorrow, with financial verification still recorded on the actual collection date (IST). Times are estimates, not guaranteed wait reductions. The simulation uses a fictional doctor and patient; never enter actual health details.
- This branch is not a clinical production release. Physical-device QR, speech provider behavior, and clinical field validation require separate acceptance. No hosting cost was added.

## Automated validation
Run `npm test` with Node 22.13+ (Node 24 recommended) after dependencies are installed. The new HTTP tests cover booking with confirmation, role guards, independent evaluators, single-use patient QR, same patient/visit, desk arrival/vitals, delay plan and calendar/patient consistency, clinician-only explicit approval, verified billing and average, continued booking, expiry/cleanup, and the production demo-mode gate. The suite also tests stale schedule previews and unsupported provider audio. Local validation does not substitute for a fresh Docker run or desktop/mobile visual acceptance.

### Repeatable release acceptance
The branch includes `scripts/experience-browser-check.cjs`, a local-only Playwright rehearsal of the entire browser journey in desktop and 390px mobile viewports. It checks horizontal overflow, uncaught page errors, the real patient app, verified outcome state and captures screenshots without publishing QR activation tokens. It requires an installed Chromium browser and Playwright. The branch-only GitHub Actions workflow `experience-release-check.yml` is configured to run the regression suite against disposable PostgreSQL, start the app using exactly `docker compose up` with no API keys or .env, then exercise both viewports and upload fictional screenshot evidence. These checks qualify the candidate only after a successful run; a configured workflow is not a passing result.
