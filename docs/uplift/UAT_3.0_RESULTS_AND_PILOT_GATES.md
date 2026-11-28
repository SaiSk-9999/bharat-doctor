# UAT 3.0 results and pilot gates

Environment:
- macOS, Node 24.11.1.
- Isolated temp database with a fresh fictional seed (`uat/run.mjs`).
- Real `.env` provider keys.
- Run on 28 Nov 2026 between 23:18 and 00:20 IST, a **Saturday night after clinic hours**.

## Automated results

| Run | Pass | Pass w/ friction | Fail | Blocked | Not run | N/A | File |
|---|---|---|---|---|---|---|---|
| Historical post-UAT (daytime, before this branch) | 146 | 3 | 0 | 9 | 10 | 1 | `uat/results-post.json` |
| Baseline, this session, `main` code, 23:18 IST | 139 | 3 | **5** | 11 | 10 | 1 | `uat/results-baseline3.json` |
| After the 3.0 changes, 00:10 IST | 138 | 3 | **5** | 12 | 10 | 1 | `uat/results-uplift3.json` |

- **The 5 failures** (BD-010, BD-019, BD-023, BD-105, BD-116) and the extra blocks (BD-018, BD-122) appear **with and without** the 3.0 changes. Each depends on free slots or unarrived bookings later *today*. After 20:00 IST every slot has elapsed. They passed in the daytime runs.
  - **Classification:** test-harness time dependence, *not verified* as product-correct until rerun during clinic hours (10:00–19:00 IST).
  - **Recommended harness fix:** a test-only clock offset.
- **BD-085** (voice-upload length check) moved from Pass to Blocked after the changes. The Sarvam account answered `402 No credits`, the server correctly paused voice (U-02), and the length check sits behind the voice check.
  - **Rerun this case after the top-up.**
- **No case moved from Pass to Fail** because of the 3.0 changes.

### Unit and regression tests

`npm test`: **59 / 59 pass**. That is the 57 existing tests plus PROVIDER-001 and PROVIDER-002.

## Release verdict

- **Demo-ready: conditional.** It becomes demo-ready once the Sarvam account is topped up. Until then:
  - Kiosk and staff voice input fall back to typing.
  - Prescription voice notes fall back to the device's voice where the browser supports the language.
  - Everything is labelled honestly.
- **Pilot-ready: no.** The gates below are open. That verdict is objective, not a matter of polish.

## Pilot gates (must close before any real clinic)

| Gate | Why it is open | Owner |
|---|---|---|
| G1 Sarvam credits / paid plan | `402 insufficient_quota_error` on 28 Nov. Voice and talking prescriptions depend on it. | Account owner (payment) |
| G2 Real-voice accuracy | Needs 10+ consented human recordings per language (te, hi, kn, en, code-mixed) with ground truth. The fake microphone is a tone, so it proves nothing (BD-111, BD-132). | Product + volunteers |
| G3 Native-language review | Telugu, Hindi and Kannada safety copy and prescription templates. Kannada wording is flagged as pending native review. Drug and schedule wording needs clinical review. | Native reviewers + clinician |
| G4 Caregiver authorisation model | A shared phone and PIN cannot tell people apart (BD-144, 145, 146, 153). Needs a consent, grant and revoke design plus individual credentials. | Product / legal decision |
| G5 Real devices | QR scan, PWA install and offline on Android and iPhone (BD-048, BD-081). Safari audio playback with Range has been implemented but **not** tested on a real iPhone. | QA on devices |
| G6 Elder usability | Targets of ≤60 s returning and ≤120 s new registration are **goals, not measured**. | Usability sessions |
| G7 Accessibility pass | 200% zoom, screen reader (VoiceOver/TalkBack), keyboard-only. Contrast is computed from tokens only. | QA |
| G8 Provider privacy | Confirm the Sarvam and Gemini data-retention settings before any real data. A DPDP review is needed. | Owner |
| G9 Time-independent UAT | Rerun the full suite in clinic hours, or add a clock offset. | Engineering |
| G10 DEMO_MODE=0 | A real clinic deployment must hide the fictional PINs. | Deployer |

## Quantitative targets (none measured in this session)

These are **targets only**:
- Registration ≤60 s / ≤120 s.
- Doctor glance ≤10 s.
- Voice-to-action ≥90%.
- Voice turn p50 ≤3.5 s.
- ≥60% of patients play their prescription audio.
- SSE refresh ≤3 s.

Historical synthetic measurements (BD-111: STT 0.4–0.6 s, LLM 0.7–1.1 s, TTS ~1.8 s on clean synthetic audio) are not real-user results.
