# Bharat Doctor: pilot validation checklist

**None of the checks below has been run yet.** Each needs hardware, people or a decision that automation can't supply. Record the date, device, browser, OS and provider versions, the tester, and the result next to each row. Use fictional patients from the seed only, and never real patient data on free-tier AI keys.

## 0. Setup (once)
- [ ] Serve the build over **https** on a test host or a secure local tunnel (the microphone needs https). Set `COOKIE_SECURE=1`.
- [ ] Reset the demo data (*Clinic setup → Kiosk & demo*). Confirm `/healthz` responds and the Sarvam and LLM keys are set.
- [ ] Devices: 1 Android phone (Chrome), 1 iPhone (Safari), 1 tablet or laptop for the kiosk, 1 laptop for staff.
- [ ] Start a stopwatch log (seconds) and a tap/turn tally sheet for every task.

## A. Live microphone conversation (BD-029, BD-052, POST-001–010 live)
| # | Script | Expected | Result |
|---|---|---|---|
| A1 | Kiosk, Tap and speak, say "yes" to consent, say the fictional number 9876543210 | Read-back of the last 4 digits; the mic reopens **without a tap** | |
| A2 | Say "yes, that's correct" | The next question is asked; no tap | |
| A3 | Restart, then at the number check say "No, the last four are 4321" | The number updates in place; the read-back repeats; no restart | |
| A4 | Repeat A1–A2 in Telugu (అవును), Hindi (हाँ / सही है) and Kannada (ಹೌದು) | Same as A1–A2 | |
| A5 | At a confirmation, say "I'm not sure" | Asked again, never advanced | |
| A6 | While the kiosk is speaking, stay silent | The kiosk's own voice is **not** taken as an answer | |
| A7 | Another person says "yes" loudly from 2 m away during an unrelated step | No action is confirmed | |
| A8 | Press **Pause listening** | The mic stops; the status says paused; a tap resumes it | |
| A9 | Deny microphone permission | A clear message; typing and buttons complete the flow | |
| A10 | Staff: "Token 14 has arrived", then a spoken "yes" | Checked in once; the audit shows one row | |
| A11 | Staff: "Token 14 has arrived", drop the Wi-Fi, say "yes", reconnect, tap Confirm | Exactly one check-in | |
| A12 | Measure end of speech → next prompt starts (20 samples) | p50 ≤ 3.5 s (record p95 too) | |

## B. Voice accuracy, 4 languages (BD-111, BD-132)
- [ ] Recruit native speakers who give consent. Each reads 10 **fictional** scripted utterances per language, 40 in total. Mix them:
  - names, numbers, complaints and medicines
  - yes / no / corrections
  - 2 code-mixed utterances
  - 2 recorded with background noise
- [ ] Prepare the expected fields for each utterance before recording.
- [ ] Record per language:
  - fields correct / total (target ≥ 80 %)
  - intent exact-match
  - corrections needed
  - **wrong patient or wrong action** (target 0, and critical whatever the totals)
- [ ] Red-flag fixtures reviewed by a clinician, 6 categories × 4 languages, including negated and historical phrases ("no chest pain", "had chest pain last year").
- [ ] Do not count synthetic text-to-speech audio as human evidence.

## C. Real phones (BD-048, BD-081, BD-110, BD-161, talking prescription)
| # | Android Chrome | iPhone Safari | Expected |
|---|---|---|---|
| C1 | Scan the kiosk QR with the camera | same | Opens the right patient's PIN setup; the kiosk resets |
| C2 | Scan the same QR again, and again after 10 minutes | same | Refused both times |
| C3 | Add to Home Screen; reopen in airplane mode | same | Already-loaded visits show an "Offline" badge |
| C4 | Visits → **Listen to prescription** (te / hi / kn / en patients) | same | **Audible** within 60 s of the doctor's approval; pause, resume, replay and speed work |
| C5 | Doctor edits and re-approves; patient replays | same | The new version is heard; the old version is labelled as history |
| C6 | Sign out; press Back; reopen | same | No previous patient data is visible |
| C7 | 200 % text zoom on each screen | same | No actions hidden; no horizontal scroll |

## D. Human task sessions (BD-043, BD-151, BD-152, BD-154–157, BD-166)
- Suggested group: 5 patients (including elders, people with low literacy and people without a smartphone), 2 caregivers, 2 desk staff, 1 nurse, 3 doctors, 1 owner.
- Get consent and use fictional scenarios. Give no coaching except emergency help.
- Measure:
  - independent completion
  - time
  - taps / turns / corrections
  - hesitation (friction rated 0–4)
  - teach-back of the next step
- Compare voice and tap with the order counterbalanced.

| Study | Target |
|---|---|
| First meaningful action at the kiosk | ≤ 5 s |
| New / returning kiosk registration | < 2 min / < 1 min |
| Desk registration | < 1 min |
| Doctor opens the glance before the consultation (10 consultations) | ≥ 7 / 10 |
| Repeat prescription approved | < 30 s; ≥ 7/10 drafts with ≤ 1 edit |
| Voice note played successfully and voluntarily | ≥ 6 / 10 |
| Patient knows wait time or "unavailable" (including the paper-slip path) | 100 % |
| Owner finds the bottleneck | ≤ 30 s |

## E. Consultation recording, live (POST-021–032 live)
- [ ] Role-play 5 fictional consultations: doctor plus "patient", mixed language. Each says the consent line first.
- [ ] For each, check against the expected fields:
  - the right source tag
  - nothing invented
  - an assessment appears only if the doctor said one
  - medicines are flagged
- [ ] Pause and resume mid-way; switch patient while it's generating; press Save & generate twice.
- [ ] Confirm that no audio file is left on the server (`DATA_DIR`), and that the transcript is visible only to that doctor.

## F. Decisions needed before a pilot
| Decision | Owner | Status |
|---|---|---|
| Caregiver identity and access model (BD-153) | Product owner + security | Open |
| 60 s voice-note limit vs the current 62 s tolerance (BD-085) | Product owner | Open |
| Background push needed for the pilot? (BD-095) | Product owner | Open |
| Paid AI tier or quota, and data handling | Product owner | Open |
| Clinical review of the danger-sign list and dose templates | Clinical lead | Open |
| Native-language review (Kannada pending; Telugu and Hindi final pass) | Native reviewers | Open |
