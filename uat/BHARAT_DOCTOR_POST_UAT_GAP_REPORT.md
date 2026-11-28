# Bharat Doctor 2.0: Post-UAT gap report

**Date:** 28 Nov 2026 · **Build:** local working tree on top of commit `33b1844`, isolated fictional databases only · **Previous report:** `../BHARAT_DOCTOR_PRODUCT_GAP_REPORT.md` (same day, earlier).

Workbook: `Bharat_Doctor_2.0_Post_UAT_Results.xlsx` (CSV copy alongside). It has the initial, reported-final and independent-retest result for every case, plus the POST regression tests and the live checks.

## 1. Totals, with denominators

| Outcome | Initial run | Reported final | **Independent retest** |
|---|---:|---:|---:|
| Pass | 118 | 146 | **146** |
| Pass with friction | 12 | 3 | **3** |
| Fail | 19 | 0 | **0** |
| Blocked | 9 | 9 | **9** |
| Not run | 10 | 10 | **10** |
| Not applicable | 1 | 1 | **1** |
| Total | 169 | 169 | **169** |

- **What 169 is:** the 168 planned workbook cases plus BD-109b, a runner-only check of the demo reset.
- **Without BD-109b:** 168 cases, 145 clean passes.
- **Clean pass rate:** 146 / 169 = **86.4 %**. This is not "100 % UAT". The other 23 checks are friction, blocked, not run or N/A, and are listed in §3.
- **Unit tests:** 32 at the earlier report, **56 now**, all passing with no keys (24 POST regression tests added).
- **Live provider checks:** **19 / 19** (`results-live-e2e.json`), real Sarvam and Gemini on fictional data.

**One case changed during the retest: BD-014.**
- The first retest run, after 18:45 IST, reported **Blocked** because same-day slots were already in the past.
- That was a weakness in the test script, not the product. The script now proves the rule on the next working day, using real free slots. Final result: Pass.
- The interim run also showed my first version of the fix expected exactly three moves. Tomorrow already has a seeded booking, so four patients move and one taken slot is skipped. **That is correct product behaviour**, and the check now derives the expected slots instead of hard-coding them.

## 2. The owner's three gaps and the urgent recheck

Full root cause and evidence: `../BHARAT_DOCTOR_CONVERSATIONAL_UX_FIXES.md`.

| Finding | Root cause | Status now | Evidence type |
|---|---|---|---|
| A: voice conversation needed a tap to confirm | The kiosk's hands-free loop excluded confirmation steps; staff voice had no spoken reply path | Fixed: spoken yes/no/corrections/choices, scoped to the pending question | Automated (simulated speech). **Live mic not run** |
| B: talking prescription failed to play | Seeded prescriptions had no voice text; no prepare/poll/retry; no byte-range support; audio not tied to its version | Fixed and **heard playing** in the in-app browser (Telugu) | **Live** te/kn/hi/en + Browser. **Real phones not run** |
| C: consultation Save didn't produce a draft | No consultation recorder existed (missing feature) | Built: consented session → source-tagged editable draft → one private note | **Live** extraction from a typed role-play + Automated. **Real two-person audio not run** |
| Urgent escalation (BD-130, J02/J03) | The staff preview needed a tap; a patient-app danger sign didn't touch the queue | Fixed: identified patient marked at once; the patient app flags today's visit | Automated + Live |

## 3. Every case that is not a clean pass

**Pass with friction (3)**
- **BD-052:** the kiosk has no way to switch back from typing to voice on a few steps.
  - Partly addressed: the orb now shows on every question while voice is on.
  - The friction rating stands until a live mic retest.
- **BD-110:** responsive checks were done in browser emulation (375, 390, 768 and 820 px, desktop).
  - The doctor workspace at 1024–1280 px was squeezed into three columns and is **fixed in this pass**.
  - 200 % zoom and real devices are still to do.
- **BD-164:** IST day boundaries were checked by code review only. A controlled clock test at 23:59 and 00:01 IST is still needed.

**Blocked (9)**

| Case | Needs | Owner |
|---|---|---|
| BD-029 | Live microphone over https (voice fill, then correction) | Team: test https setup |
| BD-048 | Real QR scan on Android and iPhone | Team with 2 phones |
| BD-081 | Install and offline on real phones | Team with 2 phones |
| BD-111, BD-132 | Consented native-speaker recordings (10 per language) with ground truth | Product owner + native speakers |
| BD-144, BD-145, BD-146 | Depend on BD-153 | — |
| BD-153 | **Product decision:** caregiver identity and access model | Product owner (security sign-off) |

**Not run (10)**
- **Need real people:** BD-043, BD-151, BD-152, BD-154, BD-155, BD-156, BD-157, BD-166 (human studies).
- **BD-059:** test of a lost live-update connection.
- **BD-158:** submission gates. The team owns these: the public repo exists but the latest work isn't pushed, and the deck and video aren't done yet.

**Not applicable (1)**
- **BD-095:** background push is optional (S) and was not shipped. It is not counted as a pass.

## 4. Defects found and fixed in this pass

| Severity | Defect | Fix | Test |
|---|---|---|---|
| P0 | A patient-app danger sign didn't flag the patient's open visit as urgent | `flagTodayUrgent()` flags it, doesn't mark arrival, names the token in the alert, is audited | POST-033, POST-034, LIVE URGENT-FROM-HOME |
| P1 | A consultation-draft medicine could read "Telma 40 40" (strength repeated in the name) | `normaliseItem()` removes the repeated strength | POST-035, live draft |
| P2 | Doctor workspace squeezed into three columns at 1024–1280 px | Three-column rule scoped to ≥ 1281 px | Browser at 820 px |
| Test script | BD-014 blocked after 18:45 IST; first fallback hard-coded slots | Next-working-day check with slots taken from `/api/slots` | Runner |

The larger fixes for gaps A–C were already in the working tree from the previous session. This pass verified them live and in the browser, and documented them.

## 5. Open decisions and remaining work (owner · exit condition)

1. **Caregiver access (BD-153).**
   - Recommended contract: each caregiver gets their own sign-in, with explicit patient-specific permission that can be revoked and audits the actor.
   - Owner: product owner. Exit: decision recorded, then implemented behind a flag with tests.
   - Until then, shared phone plus PIN is **demo-only**.
2. **Live microphone and voice accuracy (BD-029/052/111/132).**
   - Run the scripts in `pilot-validation-checklist.md` §A and §B over https.
   - Exit: field accuracy ≥ 80 % per language, no wrong-patient or wrong-action error, p50 ≤ 3.5 s.
3. **Real phones (BD-048/081/110).**
   - Android Chrome and iPhone Safari: QR, install, offline, audible prescription playback, sign-out.
4. **Native-language review.**
   - Kannada lines are marked pending review, and Telugu and Hindi need a final pass on the dose templates and emergency lines.
5. **The 60-second voice-note limit (BD-085).**
   - The server refuses notes over 62 s, which leaves a 2 s tolerance for WAV rounding.
   - Decide whether to accept the tolerance or enforce exactly 60 s.
6. **AI quota.**
   - The Gemini free tier rate-limits (429s). Every flow falls back to rules, but quality drops. A pilot needs a paid tier or a quota, and no real patient data on free tiers.
7. **Human studies** (BD-043, 151, 152, 154–157, 166): protocol in the checklist §D.

## 6. Release assessment
- **Controlled demo: ready.**
  - Every locally checkable mandatory flow passes.
  - The three owner-reported gaps are fixed and checked with live providers.
  - Simulated speech is labelled as simulated.
- **Controlled pilot: not ready.**
  - Blocked by items 1–4 above: caregiver contract, live mic, real phones, native review.
  - It also needs owner, clinical and security sign-off.
- **Production:** out of scope. It needs a deployment, a security and privacy (DPDP) review, and an operational review.
