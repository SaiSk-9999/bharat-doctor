# Bharat Doctor 5.0 hackathon release candidate 1

Submission deadline is **30 November 2026, 11:59 PM IST**. The frozen source, [demo video](../public/demo/bharat-doctor-5.mp4) and [pitch deck](Bharat_Doctor_Pitch_Deck.pdf) are indexed by the Git tag `v5.0-hackathon-rc1`.

## Evidence

| Gate | Evidence |
| --- | --- |
| Clean application startup | Ran exactly `docker compose up` in a fresh clone with a cleared environment, no `.env`, no provider keys, no prior application container or volume, and port 3000 free. Compose created the volume, seeded the fictional clinic and served `/healthz`. The public Node base was already in the daemon cache. |
| Truly cold base image fetch | The first attempt reached Docker BuildKit, which received a connection refusal from Docker Hub’s anonymous token endpoint on this runner. A separate daemon pull of the same public base image succeeded. The startup command succeeded from a fresh application project after that pull. |
| Dependency network isolation | The pinned 111 dependency tarballs are bundled and checked by npm. Docker installed them with build-step networking disabled. |
| Core OPD | `node uat/release-gate.mjs` exercised the Compose instance with fictional data. It verified signup, booking, single-use QR check-in, manual vitals, consented rules draft, approval, patient access to the approved prescription, independent payment verification, the receipt and follow-up booking visible in the clinic calendar. |
| Role boundaries | Replayed QR rejected. Front desk and another clinician could neither open the consultation nor approve its prescription. The patient could not see the draft; the assigned clinician could approve and publish. |
| Voice and fallbacks | Typed assistant queries and no-key audio handling checked. The approved prescription text was available for device read-aloud. Live provider speech remains unverified for this candidate because provider credentials were unavailable. |
| Regression | `npm test` with an isolated PostgreSQL 17 instance passed **148/148**. The tests include tenant access, a concurrent booking race, SQLite and PostgreSQL migration and restore, and demo reset with billed visits. |
| Submission materials | The narrated video uses screens captured from the candidate app with fictional data. The six-page PDF describes the same no-key workflow and identifies the pilot limitations. |
| Deployment | The existing Render service still serves the previous release. The candidate was not deployed. |

## Reproduce

1. Clone the repository at `v5.0-hackathon-rc1` into a new directory. Keep port 3000 free and use a Docker host that can obtain the public Node base image.
2. With no `.env` file or provider keys, run `docker compose up`. Open <http://localhost:3000> and check <http://localhost:3000/healthz>.
3. On a fresh fictional instance with a free slot today in IST, use Node 24 to run `node uat/release-gate.mjs`. See the README for fictional test logins.
4. To repeat both PostgreSQL tests, set the migration database URL named in the README to an isolated disposable PostgreSQL database and run `npm test`. The PostgreSQL tests use temporary schemas.

## Rollback

- Run the prior branch commit `a97e33a` in a new checkout and a separate Compose project and data volume. Keep the failed candidate’s volume available for diagnosis.
- If testing against a persistent development instance, take an offline SQLite and media bundle before swapping versions. Restore into a separate directory and verify the database and files before redirecting a test client. See the [migration map](BHARAT_DOCTOR_5.0_MIGRATION_MAP.md#11-patient-device-privacy-and-sqlite-restore-rehearsal).
- If a hosted release is later approved, capture the current Render deployment reference before promotion. Roll back to that exact deployment on health, access or core-flow failure. Preserve all existing credentials and persistent data. Never use Demo Reset as a rollback for real data.
