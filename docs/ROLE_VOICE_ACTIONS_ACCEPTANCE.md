# Role voice actions P0 acceptance

December 13, 2026 · [Local candidate](http://127.0.0.1:31997/) · [Previous stable baseline](http://localhost:31995/)

## Verified on this build

- **Reception vitals.** Generated Sarvam speech identified fictional Leela Demo, captured the full measurement set, corrected pulse from 76 to 78 and saved after explicit spoken confirmation. SQLite returned BP 120/80, pulse 78, temperature 37 °C, oxygen saturation 98%, respiratory rate 18, weight 72 kg and height 169 cm. Browser verification covered the combined token-and-readings request and the editable preview in the original modal. The authenticated consultation API showed the same values in regression. A stale proposal returned 409 and a replay returned the same receipt. An earlier live run heard “Save it” as “Seven”. The final build retains the preview on such an unclear confirmation and asks again.
- **Reception billing.** Existing bills can be read by visit. In regression, a ₹100 cash entry was staged against the actual issued bill. Spoken approval was refused. The on-screen approval endpoint wrote one pending entry and the verified amount stayed ₹0.
- **Doctor documentation.** The assigned doctor’s dictated private note was blocked before recorded consent, then saved verbatim after review. The note remained private. The existing manual prescription approval boundary remains in force.
- **Patient actions.** Full regression exercised off-script booking, exact slot selection, correction and rescheduling, stale confirmation rejection, and tenant isolation. Authoritative appointment, queue and approved prescription information continues through the existing routes.
- **Owner.** Regression checked verified collections and actual ledger behavior. The owner can retrieve current OPD metrics, workload, queues and open balances using existing queries.
- **Founder and Sahayak.** Scoped evaluator regression checked real fictional intake and token workflows and Founder registration review. Founder provisioning and owner PIN activation continue through protected manual flows.
- **Regression.** 208 passed, 0 failed, 2 PostgreSQL-dependent skips. See the bundle’s role-actions-regression.log and live-vitals-final.log. All records used were fictional.

## Boundaries and remaining coverage

- Patient discovery uses the clinic’s own directory and available schedules. Geographic discovery across clinics and symptom-to-specialty recommendation have no verified implementation.
- The original booking and registration surfaces remain available for receptionist workflows that cannot be resolved safely from a voice request. General multi-action orchestration, every queue status change and arbitrary repair of a prescription draft are not verified.
- Final clinical approval, payment verification, Founder provisioning, and protected staff, doctor and clinic setup use authorized on-screen workflows. Voice notes require an assigned clinician. A proposed change to owner note authorization was rejected by automatic review and was omitted.
- Live audio for the new end-to-end vitals path was verified in English. The earlier multilingual samples and current automated multilingual booking tests do not establish full coverage for every role and language. Physical microphone testing of the new receptionist path remains open.

The original runtime stayed on 31995. The previous Phase 2 source is preserved at 5d24187d18388a9d4c327bf485a10f08f9dba53e, and a pre-change local SQLite snapshot passed quick_check. Nothing was pushed or deployed.
