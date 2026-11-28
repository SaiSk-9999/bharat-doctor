# Technical handoff: uplift/3.0

## Run

Local, without Docker:

```bash
npm install && npm start
```

With Docker (works with no `.env`):

```bash
docker compose up --build
```

Run the tests:

```bash
npm test
```

Run UAT on an isolated fictional database (run it during clinic hours, see G9):

```bash
node uat/run.mjs <label>
```

Capture screenshots into a separate folder:

```bash
OUT_DIR=docs/uplift/screenshots-after node design-audit/tools/capture.mjs
```

The capture script also accepts `NO_KEYS=1` and `ONLY=<section,...>`.

Environment variables (no secrets in git; see `.env.example`):
- `SARVAM_API_KEY`, `LLM_API_KEY`
- `DEMO_MODE` (new, default `1`)
- `ALLOW_DEMO_RESET`, `COOKIE_SECURE`
- `DAILY_STT_LIMIT`, `DAILY_TTS_LIMIT`, `DAILY_LLM_LIMIT`

## What changed, by layer

- **Provider health** (`src/config.js`):
  - `keys.sarvam` is now a getter: key present **and** not paused.
  - `markProviderDown(name, reason, ms = 10 min)`: `src/sarvam.js` calls it on 401/402/403, or on an "insufficient_quota / no credits" body.
  - `providerState()` is exposed on `/api/status` as `providers`.
  - Every existing `keys.sarvam` check therefore falls back automatically: STT routes return 503 `key_not_set`; TTS returns `null`, so the browser speaks; prescription voice is marked `unavailable`.
  - Clients react at runtime: the kiosk switches to typed mode in the same session; the command bar shows typing.
  - Voice is retried automatically after the pause, so a top-up recovers without a restart.
- **Demo mode** (`config.demoMode`): it reaches the browser as `demo` in `/api/status` and `/api/public/clinic`. The landing page's demo block and the sign-in PIN hint render only when it is true.
- **Consultation recording** (`public/js/consult.js`). Client states:
  - `none → consent → recording ⇄ paused → stopped → transcribing → generating → ready | failed`
  - plus an *empty* state: stopped with no segments.
  - `recFinish` generates once, and only with segments.
  - `recGenerate` is guarded against re-entry.
  - The server `generate()` is already idempotent: it reuses `inFlight`, and `gen_key` skips unchanged transcripts. It refuses empty input with a 400.
  - Audio is never stored (server comment in `src/consult.js`; uploads are transcribed in memory).
- **Status label**: `STATUS.vitals` reads "Ready for doctor". The status stays the same in the database and API; only the label changed.
- **Design tokens**: see `DESIGN_SYSTEM_3.0.md`. The literal remap was done mechanically with a hex map, so it is reversible with the inverse map, or by reverting the commit.

## Safety invariants (unchanged, checked against the diff)

None of these were touched by this branch:
- Server-side RBAC and patient scope.
- Doctor-only tap approval, including voice approval refusal (screenshot `05-voice-command/refused-approval-1440.png`).
- The preview-then-confirm step for mutating voice tasks.
- PIN lockouts.
- One-time QR.
- Duplicate-token guards.
- CSV formula escaping.
- Audit logging.
- Deterministic danger-sign rules before AI.
- The approved-version visibility rule.

## Rollback

All the work is on branch `uplift/3.0`. `main` (`f2c037d`) is the submitted build and the one the live link runs. No database migration was added.

## Open decisions

- **Caregiver model (G4).**
- **Whether a quota pause should page the owner:** today it only logs `[provider] sarvam unavailable` and reports it on `/api/status`.
- **The test clock offset for UAT (G9).**
