# Awaaz Order: hackathon submission kit

## Google Form fields

**Team name:** _fill in_
**Members:** _fill in_
**Tracks:** 01 Orders & Operations (main), 02 Customers, 03 Growth
**Repository:** https://github.com/Saadia-Asghar/awaazorder
**Video:** _paste a Drive/YouTube link set to "anyone with the link"_

**Short description (paste this):**

> **For:** small wholesalers and sub-distributors in Pakistan who serve 50–300 kiryana shops with an owner and a few staff.
>
> **Problem:** shops place orders as Urdu/Punjabi WhatsApp voice notes and calls. Every night the owner or munshi replays dozens of notes and copies them into a register. That is where orders are missed, duplicated or disputed. The funded B2B apps (Bazaar, Retailo, Dastgyr) tried to replace the wholesaler and asked retailers to install apps; most of them scaled back.
>
> **What Awaaz Order does:** retailers keep sending voice notes, with nothing to install. Each note is stored in Amazon S3 and transcribed with Amazon Transcribe (the Hindi model handles everyday spoken Urdu, since Transcribe has no Urdu model). Amazon Bedrock (Amazon Nova 2 Lite) then turns it into order lines grounded in the wholesaler's own catalog, with bazaar units (peti, darjan, dabba, "paanch kilo" = one 5 kg tin), prices and stock. The owner sees the audio, transcript and colour-coded lines on his phone. He fixes any yellow line, and the app learns that nickname for next time. When he taps Approve, a Roman Urdu confirmation goes back on WhatsApp, stock is reserved, and the order joins a route pick list with printable challans. A Reminders tab learns each shop's reorder rhythm and drafts "same order as last time?" messages and udhaar reminders, all of which also need the owner's approval.
>
> **Responsible design:** nothing with items, prices or reminders reaches a retailer without the owner's approval. Approve is blocked while any line is unknown or out of stock. Original audio and a full audit log are kept. Bedrock can only choose catalog ids, and invented ids are rejected. A "cancel" reply flags the order but never cancels it automatically. An owner PIN protects the dashboard. All data is synthetic and labelled.
>
> **AWS (live in ap-southeast-2):** AWS Lambda with an https Function URL, Amazon Bedrock (Nova 2 Lite), DynamoDB, S3 for voice notes, CloudFormation, a least-privilege IAM role, and CloudWatch Logs. Amazon Transcribe is supported in the code (`USE_TRANSCRIBE=true`) but blocked on our Free-plan account, so the live demo does speech-to-text in the browser (Chrome Web Speech, Urdu ur-PK).
>
> **Built during the hackathon;** no earlier code was reused.

## Video (2–3 minutes), shot list

1. **0:00–0:20 Hook:** a phone screen full of voice notes. "Haji sahib ke paas raat ko 40 voice notes hote hain."
2. **0:20–0:40 Problem:** copying notes into a register leads to missed orders and "maine 2 carton bola tha" disputes. Say that marketplaces tried to replace the wholesaler.
3. **0:40–1:40 Live flow:** send a voice note (WhatsApp sandbox, or *Naya order → Voice note*). It appears in the Inbox. Play the audio and show the transcript and lines. Fix the yellow Tapal line and show the "Naye naam yaad" toast. Approve: show the dialog with the exact message, then the phone receiving it.
4. **1:40–2:00 Learning:** send "teen peti tapal danedar" again and it comes back green.
5. **2:00–2:20 Growth:** Reminders tab: 5 shops due, about Rs 3.2 lakh waiting. Approve one reorder nudge and record one JazzCash payment.
6. **2:20–2:40 Ops:** pick list per route plus a challan. Today tiles: minutes to approve, lines approved without edits.
7. **2:40–3:00 AWS and close:** show the architecture (S3 → Transcribe → Bedrock → DynamoDB → approval → WhatsApp). "Customer waise hi voice note bhejein. Order khud ban jaye ga."

## Likely judge questions

| Question | Answer |
|---|---|
| Transcribe has no Urdu, so how does this work? | We use the Hindi (hi-IN) model; spoken everyday Urdu and Hindi share most of their vocabulary. A custom vocabulary adds brand and unit words. Bedrock reads the Devanagari transcript with the catalog. The owner always sees the audio and can retype, so a recognition mistake can never send a wrong order. |
| What if the AI is wrong? | Every line has a confidence colour. Red lines block approval, and yellow lines show 2–3 alternatives. Bedrock can only return catalog ids. Nothing goes out without the owner's tap. |
| Why would a wholesaler pay? | It saves the nightly copying hours, cuts disputes because the audio is kept as proof, and the reorder and udhaar reminders bring in sales and cash. Pricing should be per order so cost scales with use (to be validated with real wholesalers). |
| How is this different from WhatsApp bots like Wati? | Those are generic inboxes. We do B2B order extraction against the wholesaler's own catalog, with bazaar units, stock, an approval step, pick lists and udhaar. |
| Data privacy? | Audio sits in a private, encrypted S3 bucket. Transcripts expire after 30 days (lifecycle rule). The dashboard is PIN-protected. The demo uses only synthetic data. |
| What's next? | A pilot with one wholesaler; WhatsApp Business API sender; streaming transcription; Urdu-specific speech-to-text if accuracy needs it. |
