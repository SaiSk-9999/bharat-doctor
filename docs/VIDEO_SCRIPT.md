# Bharat Doctor: 3-minute demo video script

**Target length:** 2:45, leaving 15 s of buffer; YouTube rejects anything over 3:00. **Upload:** YouTube, *Unlisted*.
**Tone:** a product launch, not a code walkthrough. Every scene shows the product working by **real voice**.

---

## Before you record (15 min)

1. **Wake the live link**: open https://bharat-doctor.onrender.com and wait until it loads. Recording on the live link proves it's real.
2. **Reset the demo data**: Staff → sign in as Dr. Rao (PIN **1111**) → *Clinic setup* → *Sahayak & demo* → **Reset demo data**.
3. **Open four Chrome windows** (or tabs) and sign in ahead of time:

   | Window | URL | Sign in | Size |
   |---|---|---|---|
   | Sahayak | `/kiosk` | PIN **4444** | DevTools device mode **768×1024** (iPad) |
   | Front desk | `/staff` | **Swathi**, PIN **4444** | full screen |
   | Doctor | `/staff` (second Chrome profile or incognito) | **Dr. Srinivas Rao**, PIN **1111** | full screen |
   | Patient | `/app` | phone **9848012345**, PIN **2345** | device mode **iPhone 12 Pro** |

4. **Quiet room, and mic close to your mouth.** Use the laptop or AirPods mic.
5. **Record:** `Cmd + Shift + 5` → *Record Entire Screen* → *Options* → **Microphone: your mic**. Or use OBS or Loom if you prefer.
6. Record **scene by scene**, so a mistake costs one scene, not the whole video. Join the clips in iMovie, CapCut or Clipchamp and add the subtitles below as captions.

---

## The script

### Scene 1: The hook (0:00–0:12)
**Screen:** landing page, slow scroll.
**You say (voice-over):**
> "In India's small clinics, a patient tells their story three times: to the receptionist, to the nurse, to the doctor. Everything is typed or written. Bharat Doctor lets the whole clinic run by voice, in the patient's own language."

**On-screen text:** *Bharat Doctor · Voice-first OPD for Bharat's small clinics*

### Scene 2: The patient speaks Telugu at Sahayak (0:12–0:50) ★ hero moment
**Screen:** Sahayak window. Tap **తెలుగు**, then the big mic button.
**Flow (speak naturally; Sahayak talks back in Telugu):**
1. Sahayak asks for consent → you say **"అవును"** (*yes*).
2. Sahayak asks for your phone number → say **"తొమ్మిది ఎనిమిది నాలుగు ఎనిమిది సున్నా ఒకటి రెండు మూడు నాలుగు ఐదు"** (98480 12345).
3. It reads back the last four digits → say **"అవును, సరైనదే"** (*yes, correct*).
4. It greets **Lakshmi** by name and asks what is troubling her. **Don't say "yes" here**: tell the problem straight away: **"నాకు రెండు రోజులుగా జ్వరం, ఒళ్ళు నొప్పులు"** (*fever and body pain for two days*).
5. It asks whether she still takes her usual medicines (Metformin, Glimepiride, Amlodipine) → say **"అవును"**.
6. It reads everything back → say **"అవును"** → **token number + QR code** (tested 29 Nov: token with Dr. Rao, this evening).

*On a Sunday only Dr. Rao works (evenings), so Sahayak books him automatically and skips the doctor question.*

**Point at on camera:** the orb changing colour (blue = listening, teal = speaking), the **"What I heard"** caption, and the step chips moving.
**Voice-over (as the screen opens):** "Meet Sahayak, the clinic's voice check-in."
**Subtitle:** *Sahayak · No typing. No forms. The patient just talks, in Telugu.*

### Scene 3: Same Sahayak, Hindi and Kannada (0:50–1:05)
**Screen:** tap **Start over** → **हिन्दी** → mic → say **"हाँ"** to consent, then the number. Cut. Tap **Start over** → **ಕನ್ನಡ** → mic → say **"ಹೌದು"**.
**Voice-over:** "Telugu, Hindi, Kannada or English. It even handles code-mixing."
**Subtitle:** *4 Indian languages · speech by Sarvam AI*

### Scene 4: The front desk runs the day by voice (1:05–1:30)
**Screen:** front desk → **OPD Command Center**. Press **/** or click **Speak to Bharat Doctor**.
1. Say: **"Dr. Rao will be 30 minutes late."**
2. The **"Check before it happens"** preview shows every affected token's new time.
3. Say **"yes"** → confirmed. Patients get an in-app notice.
4. Say: **"Token 9 has arrived."** → preview → **"yes"** → Priya moves to *Needs vitals*.

**Subtitle:** *Every change is previewed. Nothing happens until a person confirms.*

### Scene 5: The doctor dictates, AI drafts, the doctor approves (1:30–2:10)
**Screen:** doctor → **Consultations** → open **Arjun Gowda**.
1. Show **At a glance** (2 s): problem, medicines, source tags.
2. Click **Dictate** and say:
   > "Tablet Dolo 650, one-one-one after food for three days. Telma 40, one tablet in the morning."
3. The draft fills in. Telma has **no duration**, so it's **flagged red**: *"Not said in the dictation. Set it before approving."* Type **30**.
4. **The safety moment:** open the voice bar and say **"Approve the prescription."**
   It refuses: *"Approval needs your tap on Approve & share."*
5. Tap **Approve & share with patient** → **Approved v1**, and a **Kannada voice note** is generated.

**Voice-over:** "The AI only drafts. Only the doctor's tap sends anything to the patient."
**Subtitle:** *AI drafts · Doctor decides*

### Scene 6: The patient hears their prescription at home (2:10–2:28)
**Screen:** patient phone window → **Visits** → **Listen to your prescription** ▶. Let 5–6 s of Telugu audio play out loud.
**Voice-over:** "Elders who can't read a prescription can listen to it, in their language, as many times as they need."
**Subtitle:** *Talking prescription · Telugu · Hindi · Kannada · English*

### Scene 7: The owner sees the whole clinic, and it never breaks (2:28–2:45)
**Screen:** Dr. Rao → **Today** dashboard (2 s), then a quick cut to Sahayak **typed mode**.
**Voice-over:**
> "The owner sees bottlenecks live. And if the internet or the AI is down, everything falls back to typing and the phone's own voice, so the clinic never stops. Open source, runs with one Docker command."

**On-screen text, as bullets:** *Sarvam AI speech · Gemini understanding · works without keys · `docker compose up`*

### Scene 8: Close (2:45–2:55)
**Screen:** landing page or logo.
> "Bharat Doctor. Tell your story once."

**On-screen text:** *bharat-doctor.onrender.com · github.com/SaiSk-9999/bharat-doctor*

---

## If something goes wrong while recording
- **Sahayak mishears:** say the correction ("No, the last four are 2345"); that's a feature worth showing. Or re-record the scene.
- **It's slow (free host):** cut the waiting out in the editor. Never speed up the voice audio.
- **Over 3:00:** shorten Scene 3 first, then Scene 7.
- **Keep it honest:** don't fake or dub the app's responses. Everything on screen must be the real product.

## YouTube upload
- **Title:** *Bharat Doctor: Voice-first OPD for India's small clinics (Telugu · Hindi · Kannada · English)*
- **Visibility:** **Unlisted** (public also works; private is rejected).
- **Description:** paste the first paragraph of the README, then the live link and the repo link.
