# Bharat Doctor 2.0: Product Gap Report (UAT)

**Build:** local, `docker compose up` on localhost:3000. **Run date:** 28 Nov 2026.
**Data:** fictional seed data only. No real patient data was sent to the AI or speech providers.
**Source:** `Bharat_Doctor_2.0_E2E_UAT.xlsx` (168 cases, 13 journeys, 70 stories). The original workbook was not modified.
**Results:** `uat/Bharat_Doctor_2.0_UAT_Results.xlsx`, which has initial vs final results for every case.

## 1. Executive summary

| Outcome | Initial | Final |
|---|---:|---:|
| Pass | 118 | **146** |
| Pass with friction | 12 | **3** |
| Fail | 19 | **0** |
| Blocked | 9 | 9 |
| Not run | 10 | 10 |
| Not applicable | 1 | 1 |
| **Total** (168 workbook cases + 1 runner-only check, BD-109b) | 169 | 169 |

**Unit tests:** 24 → 32, all passing.

**Defects found and fixed: 10 P0, 10 P1 and 5 P2.**
- The 10 P0s were safety and privacy problems. The worst five:
  - A PIN reset left lost phones signed in.
  - The patient app had no way to sign out on a shared phone.
  - Prescription dictation silently filled in a 5-day course nobody said.
  - Staff voice noticed "chest pain" and did nothing with it.
  - A double-tap at the desk created two tokens.
- Three of the first-run failures were test-script errors, not product bugs. They are marked "Test harness" in the workbook. One of those retests then found a real bug I had introduced: the new duplicate guard blocked a legitimate same-day visit to a second doctor. It is fixed and has a regression test.

**What is still open is everything that needs people or devices:**
- real voices and accents
- real phones (QR scan, install, offline)
- elder and low-literacy usability
- doctor studies
- one product decision on caregiver access

**Release recommendation: Ready for controlled demo.** It is not yet ready for a pilot; see section 6.

## 2. User-wise gap analysis

**Patient (kiosk and app)**
- **Fixed:**
  - Sign-out that wipes this device's saved records (BD-161).
  - A PIN reset or change signs out other devices (BD-079).
  - The kiosk says up front when no booking is possible, and tells the desk (BD-003, BD-047).
  - Without the AI, "fever for 3 days, taking Dolo 650" still fills duration and medicines.
  - The kiosk form and conversation both offer a way back to voice after typing (BD-052).
  - "Diagnose this" and dose questions get the fixed "ask your doctor" answer (BD-102, BD-141).
  - Uploads are checked by file content (BD-084) and voice notes are limited to 60 s on the server (BD-085).
- **Open:**
  - Real phone QR scan, install and offline use (BD-048, BD-081).
  - Real accented or noisy speech accuracy (BD-111, BD-132).
  - Elder and low-literacy sessions (BD-151, BD-166).
  - Caregivers cannot be told apart from the patient (BD-144–146, BD-153).

**Front desk**
- **Fixed:**
  - Duplicate guard: a repeat submit offers "Open token N / Book anyway" (BD-159).
  - Registration drafts survive a closed drawer, with Resume or Discard (BD-118). Retest found that one tap opened two drawers; fixed in the shared click handler.
  - Half BP readings are refused (BD-033).
  - "15+ min late → No-show?" is suggested, never applied automatically (BD-056).
  - Formula cells in the CSV export are neutralised (BD-163).
- **Open:**
  - The spoken half of "voice fill, then correct" needs a live microphone over https (BD-029).

**Doctor**
- **Fixed:**
  - Dictation never fills in a duration or dose that wasn't said; the gaps are highlighted and approval is blocked until they are set (BD-066).
  - Spoken Hindi and Telugu medicine names are normalised without the AI (BD-034).
  - Voice can never approve a prescription, and "copy the previous prescription as a draft" makes a draft only (BD-135).
  - A doctor naming another doctor's queue gets a clear refusal (BD-128).
  - The patient identity bar stays pinned in consult (BD-137).
- **Open:**
  - Glance rate, edit rate and voice-note engagement studies (BD-155–157).

**All staff (voice command bar)**
- **Fixed:**
  - A danger sign raises a critical alert and a "Mark urgent" preview (BD-130), shown in the browser.
  - Prompt injection is refused and audited (BD-129).
  - On connection loss, confirm keeps the preview and says it is safe to retry (BD-150).
  - Denied actions are audited (BD-009).

**Owner**
- **Fixed:**
  - "Who's still waiting", "how many visited yesterday" and "longest queue" are understood (BD-147, BD-134).
  - A banner names the bottleneck doctor (BD-148).
- **Open:**
  - The submission gates (public repo, deck, video; BD-158) are the team's to do.

## 3. Engineering change log

Every fix is retested by `uat/run.mjs` (the same case ID). Cases marked † also have a unit test in `test/regressions.test.js`.

| Test IDs | Root cause | Files | Solution | Evidence (after) |
|---|---|---|---|---|
| BD-079 † | A PIN reset didn't revoke existing sessions | src/auth.js, src/routes/patient.js | Reset deletes all sessions on that phone; a PIN change keeps only the current device | The old session gets 401 |
| BD-161 | No sign-out; localStorage kept the last patient's data | public/js/patient.js | Sign out button; clears `bd_*` copies; a 401 also clears them | Browser: keys 1 → 0, `/me` 401, login screen, 2 taps |
| BD-159, BD-036 † | No server duplicate guard; my first guard was too broad | src/patients.js, server.js, public/js/register.js | 409 with the existing token, per person + day + doctor; undated bookings check upcoming visits with the same doctor | Parallel submits → 1 appointment; same-day second doctor allowed |
| BD-066 † | The normaliser defaulted days = 5 and dose = 1-0-1 | src/rx.js, public/js/consult.js | Missing fields stay empty, are listed and highlighted, and approval returns 422 | `missing: [days]`, approve 422 |
| BD-033 † | Half a BP reading was accepted | src/patients.js | `bp_incomplete` error | 400 "enter both" |
| BD-034 † | Without the AI, Indic drug words were stored raw | src/understand.js | `normaliseMedicineText` (Devanagari, Telugu, Kannada names and spoken strengths) | Hindi → "Dolo 650", Telugu → "Telma 40" |
| BD-130 | A staff danger flag was computed but ignored | src/actions.js, src/schedule.js, src/routes/staff.js, public/js/command.js, public/js/appointment.js | Critical alert + urgent preview; `markUrgent`; Mark urgent button | Browser: red banner + preview |
| BD-128 | A named doctor outside the caller's scope was ignored | src/actions.js | Reject with an explanation | status `rejected` |
| BD-135, BD-147 † | No voice-approve refusal; missing phrasings; dates ignored | src/actions.js | Refuse approval by voice; new rules; dates only from spoken words | Draft only; approve → rejected |
| BD-129 | No injection handling | src/actions.js, public/js/command.js | `refused` status, audited | Browser: refusal banner |
| BD-102, BD-141 † | Gaps in the advice word list (and "diagnos" never matched "diagnose") | src/safety.js | Extended list in 4 languages | All 4 probes → fixed advice line |
| BD-003, BD-047 | No availability check before intake | src/routes/intake.js, src/intake.js, public/js/kiosk.js | `bookingAvailable` + banner + desk alert | No fabricated token; alert present |
| BD-084 | Upload type trusted the header | src/routes/patient.js | Magic-byte check | Fake PDF → 415 |
| BD-085 | Voice length checked only in the browser | src/routes/patient.js | WAV header duration > 62 s → 413 | 70 s note → 413 before speech-to-text |
| BD-163 | CSV formula injection | src/routes/staff.js | Prefix `= + - @` cells | No `"=HYPERLINK` in the export |
| BD-118 | Form state lived only in the drawer | public/js/register.js, public/js/core.js | sessionStorage draft + Resume; innermost click handler wins | Browser: 1 dialog, both fields restored |
| BD-009 | 403s not audited | src/auth.js, server.js | `denied.role` and `denied.scope` audit rows | Audit rows present |
| BD-150 | Lost connection on confirm looked like "nothing changed" | public/js/command.js | Keep the preview; "tap again, it won't repeat" | Code + idempotent server confirm |
| BD-056, BD-148, BD-137 | Missing nudges | public/js/opd.js, public/js/owner.js, public/css/staff.css | No-show suggestion, bottleneck banner, sticky identity bar | Runner checks |
| BD-025 (AI down) † | Without the AI, the multi-field turn fell back to asking each field | src/understand.js | Rules extract "for N days" and "taking X" | Rules → fever / 3 days / Dolo 650 |
| BD-011, BD-049 | **Test harness**: seed-booked slots; a fixed kiosk script drifted | uat/run.mjs | Free slots from `/api/slots`; kiosk answers by step | No product change |

## 4. Before / after (measured only)

- **Case outcomes:** see the table in section 1. Fail went 19 → 0; Pass with friction went 12 → 3; Pass went 118 → 146.
- **Unit tests:** 24 → 32 (all pass, run offline with no keys).
- **Patient sign-out on a shared phone:** not possible before. Now 2 taps, and 1 → 0 records left on the device.
- **Unsaved registration after closing the drawer:** before, everything was lost (re-typing needed). Now Resume restores the phone and name in 1 tap.
- **Two identical desk submits:** 2 appointments before, 1 after.
- **70 s patient voice note:** before, it was accepted by the server. Now it is refused (413) before speech-to-text.
- **Full UAT runner:** about 38 s per run.

Human timings (registration under 60 s, prescription under 30 s, and so on) were **not** measured. They need real users (BD-043, BD-152, BD-154–157).

## 5. Remaining product decisions and open work

1. **Caregiver access model (BD-153, which blocks BD-144–146).** Today a family shares one phone and PIN, with a "whose details" picker.
   - Before a pilot, decide whether each caregiver gets their own consented, revocable access with attribution.
   - This is a product and security decision for the owner.
2. **Real-voice accuracy (BD-111, BD-132).** About 10 consented native-speaker recordings per language, with ground truth, are needed.
   - Synthetic round-trip tests are not evidence of real-world accuracy.
3. **Device matrix (BD-048, BD-081, BD-110).** Needed on real devices:
   - QR scan, install and airplane mode on one Android and one iPhone
   - landscape tablet and 200% zoom
4. **Live microphone over https (BD-029).** Includes the kiosk "Tap to speak" after typing (BD-052).
5. **Background push (BD-095).** Not shipped (in-app notices only). Decide whether a pilot needs it.
6. **AI provider limits.** The Gemini free tier returns intermittent 429s. Every flow falls back to rules (verified), but quality drops. A pilot needs a paid tier or a quota.
7. **Midnight IST boundary (BD-164).** By code review only; not simulated.
8. **Human studies:** BD-043, 151, 152, 154–157, 166.
9. **Submission gates (BD-158):** public repo, deck and video (the team's to do).

## 6. Release recommendation

**Ready for controlled demo.**

Every automated and browser-checkable case passes, all P0 safety and privacy defects found are fixed, and each fix has a retest. It runs without keys and with no AI available.

It is **not yet ready for controlled pilot testing**, for four reasons:
- Real-voice accuracy is unmeasured.
- The caregiver access model is undecided.
- No real phone has been tested.
- Live-microphone capture has not been exercised over https.

Close items 1–4 in section 5 and the build moves to pilot-ready.
