// Cases that cannot be honestly automated by the HTTP runner. Each has a classification that
// reflects what was actually observed (browser sessions on localhost, 28 Nov 2026) or why it is
// blocked / not run. Nothing here is marked Pass without an observation.
const B = (actual, limits) => ({ result: 'Blocked', actual, limits, friction: null });
const NR = (actual, limits) => ({ result: 'Not run', actual, limits, friction: null });
const P = (actual, evidence, limits = '') => ({ result: 'Pass', actual, evidence, limits, friction: 0 });
const PF = (actual, rating, severity, root, evidence) => ({ result: 'Pass with friction', actual, friction: rating, severity, root, evidence });

export const MANUAL = {
  'BD-029': B('Typed correction after voice fill verified (desk form fields stay editable and override). Live microphone capture blocked in the test browser, so the spoken half was not run.', 'Needs a real mic over https.'),
  'BD-043': NR('All first-screen elements present and verified in browser (clinic name, one Tap-and-speak orb, invitation in 4 languages, type/help). The ≤5 s first action needs uncoached users.', 'Human usability session required.'),
  'BD-044': P('Engine order verified (BD-025/046): consent → phone (keypad skips confirm) → name/age → problem (+duration/meds in one turn) → meds/allergies → doctor → read-back → token.', 'runner BD-025/BD-046; browser kiosk session', 'New-patient <2 min with real speech not measured.'),
  'BD-048': B('One-time handoff verified via API (BD-049) and the QR screen with 3 steps in browser. Scanning with a real Android/iPhone, install and OS prompts not possible here.', 'Needs physical Android + iPhone.'),
  'BD-050': P('Kiosk shows "No smartphone? Show token N at the front desk"; desk prints slip with QR + PIN (BD-036); nothing requires install or notifications.', 'browser kiosk booked screen; runner BD-036'),
  'BD-052': PF('"Prefer to type?" switches the current question to typing and keeps earlier answers; there is no way to switch back to voice for later questions.', 1, 'P3', 'Type mode is one-way per session.', 'browser kiosk'),
  'BD-059': NR('Reconnect logic exists (EventSource retry, "Reconnecting…" indicator, authoritative refetch on reconnect) but a disconnect/reconnect was not exercised in the browser.', 'Run with network throttling.'),
  'BD-073': P('No ambient capture: microphone only starts on an explicit tap (kiosk orb, command bar, dictate, vitals mic); no background recording code path.', 'code review + browser (pane reports mic requests only after taps)'),
  'BD-075': P('After approval the desk drawer shows "Play for patient"; a real Telugu voice note was ready ~8 s after approval in the earlier live run (PRD: ≤1 min).', 'earlier live run: voice_status ready after 8 s; 53 s WAV'),
  'BD-081': B('Manifest, service worker (offline app shell) and per-patient "last saved" copies with an "Offline" badge exist; installing on a real phone and airplane-mode test not possible here.', 'Needs real device.'),
  'BD-082': P('Today shows token, doctor, slot, queue position + estimate labelled "estimate", doctor status; updates via live events (status change reflected).', 'browser 390px patient session'),
  'BD-089': P('Doctor and patient use the same adherence function (self-reported, scheduled doses whose time has passed); undo changes both; no data → hidden, not 0%.', 'test/core.test.js + runner BD-063'),
  'BD-094': P('Doctor delay options are 15/30/60 min, so changes are always 0 or ≥15 min; notices fire only for ≥15-min changes; moved-notice actions always act on the current appointment.', 'src/schedule.js setDoctorStatus'),
  'BD-095': { result: 'Not applicable', actual: 'Optional (S) background web push was not shipped. In-app notices always exist and a system notification shows while the app is open. Recorded as a scope decision, not a pass.', friction: null, limits: 'Implement VAPID push for background delivery.' },
  'BD-107': P('docker compose --env-file /dev/null: app on :3000 seeded, live-voice endpoints return {"error":"key not set"}, typed kiosk flow and non-AI actions work.', 'run 28 Nov (no-keys container)'),
  'BD-110': PF('Checked: staff calendar + OPD at 375px (no horizontal scroll), patient app 390px, kiosk 768×1024 portrait and 1440 desktop. Keyboard focus rings present. Landscape tablet and 200% zoom not checked.', 1, 'P3', 'Partial device matrix.', 'browser screenshots'),
  'BD-111': B('Needs 10 consented human recordings with ground truth. Simulated: Sarvam TTS→STT round-trip returned the exact sentence in te/hi/kn/en (clean synthetic audio; NOT a real-voice accuracy result). Measured STT ~0.4–0.6 s, LLM ~0.7–1.1 s, TTS ~1.8 s.', 'Real-voice accuracy unmeasured.'),
  'BD-117': P('Desk registers on behalf, prints slip, checks in, Vitals Mode, doctor approves, desk "Play for patient" + printed A4 Rx: no phone, app, QR or notification needed.', 'runner BD-027/036/116; browser OPD + vitals + approval'),
  'BD-119': P('Vitals Mode: next patient preselected, name/token always visible, typed/spoken line fills highlighted fields with units, Save & next; desk role cannot edit clinical records.', 'browser Vitals Mode screenshot'),
  'BD-121': P('OPD lanes show one relevant action per card (Arrived / Vitals / position / In room / Play).', 'browser OPD screenshot'),
  'BD-131': P('Microphone blocked in the test browser → kiosk switched to typing with "The microphone isn\'t working. Please type."; command bar shows typing path.', 'browser kiosk session'),
  'BD-132': B('Typed Hindi command understood via AI (queue.show). Real accented / code-mixed / noisy speech not available.', 'Needs native speakers.'),
  'BD-136': P('Browser: Same as last time → one dictated line → Approve & share in one panel next to the glance; identity bar + draft label "Draft · not shared".', 'browser consult session', 'Human <30 s not timed.'),
  'BD-138': P('Patient app: Today / Medicines / Visits / Notices with localized labels, unread badge and Ask button; common tasks ≤2 taps.', 'browser 390px'),
  'BD-144': B('No explicit caregiver delegation exists: family access = shared phone + PIN with a "whose details" picker. Grant/revoke per caregiver needs an authorization model decision (see BD-153).', 'Product + security decision required.'),
  'BD-145': B('Within the shared-PIN model a person must be selected before anything loads (409 otherwise) and Ask is scoped to that person. Multi-relative caregiver delegation not built (decision required).', 'Depends on BD-153 decision.'),
  'BD-146': B('Updates are attributed to "<patient> (patient app)"; a caregiver cannot be distinguished because the credential is shared.', 'Depends on BD-153 decision.'),
  'BD-151': NR('Text/tap/keyboard alternatives exist for every voice action; visible focus; status not colour-only. Elder / low-vision / motor sessions not run.', 'Human accessibility session required.'),
  'BD-152': NR('Both paths exist and reach the same state (runner: voice check-in vs button check-in). Randomized untrained-user comparison not run.', 'Human study.'),
  'BD-153': B('Decision required: current demo = phone+PIN family access, one-time kiosk QR, slip QR with phone only. Production needs per-caregiver consent, revocation and individual credentials (SMS OTP after DLT).', 'Product/security owner decision.'),
  'BD-154': NR('Every registered+arrived patient gets an estimate or "tell the desk when you arrive"; paper slip lacks a wait estimate. 10-person observation not run.', 'Human observation.'),
  'BD-155': NR('Glance-before-consult % is measured automatically in Owner → Day summary. 10 scripted consultations with a doctor not run.', 'Needs doctors.'),
  'BD-156': NR('Edit-rate study needs 10 real dictations.', 'Needs doctors + voices.'),
  'BD-157': NR('Voice-note plays are counted automatically (Owner card). 10-user engagement study not run.', 'Human study.'),
  'BD-158': NR('Submission gates (public repo, deck, video) are owned by the team and not done yet; .env.example, README and no-key start are ready.', 'Team action.'),
  'BD-166': NR('Low-literacy teach-back requires participants.', 'Human study.'),
  'BD-167': P('Cancel before confirm leaves state unchanged (BD-126); Taken undo within 10 min (BD-088); wrong doctor/date fixable before confirm via "Change what I said" or chips.', 'runner BD-126/BD-088'),
};
