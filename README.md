# Awaaz Order

**▶ Live app: https://lqlx5dxw3omdqb7lgrrcoeza7q0jkoja.lambda-url.ap-southeast-2.on.aws/**: open it, pick Urdu or English, and tap **Try demo** (no sign-up), or create your own shop. All demo data is made up.

**Kiryana shops send Urdu/Punjabi WhatsApp voice notes to their wholesaler. Awaaz Order turns each one into a priced, stock-checked order that the owner approves in one tap. Only after that approval does the confirmation go back on WhatsApp.**

AWSome Build Hackathon 1.0 (GIKI), theme *Karobar, Redefined*. Tracks: **01 Orders & Operations**, **02 Customers** and **03 Growth**.

> **SYNTHETIC DATA.** Every shop, phone number, price, stock level and voice note in this repo and demo is made up. Brand names are used only as catalog item names. No real person's data is used.
>
> Built during the hackathon (11–12 Dec 2026). No earlier code was reused.

---

## The problem

Small wholesalers ("thok" dealers) serve 50–300 kiryana shops. Those shops order by phone call and WhatsApp voice note. Every night the owner or his munshi replays dozens of notes and copies them into a register. That copying step is where orders go missing, get duplicated or turn into "maine 2 carton bola tha" arguments.

Funded B2B apps (Bazaar, Retailo, Dastgyr, Tajir) tried to replace the wholesaler. Most of them cut back or shut down their delivery operations. Awaaz Order takes the other route: it gives the wholesaler a faster tool and leaves the retailer's habits alone. Retailers install nothing.

## What it does

| Step | What happens | AWS |
|---|---|---|
| 1. Voice note arrives | Twilio WhatsApp sandbox → `/webhooks/whatsapp`. Audio is downloaded and stored, and the retailer is matched by phone number (an unknown number becomes "New shop"). An instant receipt is sent, with no items or prices in it | **S3** |
| 2. Speech to text | Batch transcription with the **Hindi (hi-IN)** model. Transcribe has no Urdu model, but everyday spoken Urdu and Hindi share most of their vocabulary. An optional custom vocabulary adds brand and unit words | **Amazon Transcribe** |
| 3. Understand the order | An LLM on Bedrock (Amazon Nova 2 Lite by default, or Claude) reads the transcript **plus this wholesaler's own catalog and learned nicknames** and returns JSON lines (product id, qty, unit, confidence, the words it heard). Invented product ids are rejected | **Amazon Bedrock** |
| 4. Normalise | Bazaar units are converted: peti/carton/dabba, darjan = 12, kilo/litre as a pack size ("Dalda paanch kilo" = one 5 kg tin), aadha/sawa/dedh/dhai. Prices and stock are applied, and a substitute is suggested when stock runs short | — |
| 5. Owner reviews | Mobile dashboard shows the audio, transcript and colour-coded lines (green = sure, yellow = check, red = not found). **Approve stays disabled while anything is red or out of stock** | **DynamoDB** |
| 6. Human approval | The owner sees the exact WhatsApp message and recipient, then approves. Stock is reserved and the confirmation is sent. Every step goes into the audit log | DynamoDB |
| 7. Learns | When the owner corrects a line ("tapal danedar" → 950 g), that nickname is saved and the next order matches it automatically | DynamoDB |
| 8. Pack & deliver | Pick list per route plus a printable challan per shop. Marking an order Delivered adds it to the shop's udhaar balance | — |

### Reminders: reorders and udhaar (Growth track)

| Feature | What it does |
|---|---|
| **Reorder nudges** | Learns each shop's own rhythm from past orders (for example "orders every ~5 days; last order 8 days ago") and its usual items, then drafts a Roman Urdu "pichli dafa jaisa order bhej dein?" message with an estimated value. The *Reminders* tab lists overdue shops and the total value waiting to be ordered. |
| **Udhaar reminders** | Shops with a balance of Rs 5,000+ and no payment for 7+ days get a polite drafted reminder covering cash, JazzCash, Easypaisa or bank. |
| **Payments** | Record cash, JazzCash, Easypaisa or bank payments against a shop. The balance and last-payment date update, and the payment history shows on the shop page. |
| **Owner approval** | Every reminder opens in an editable dialog and is sent only when the owner taps Approve. A shop isn't suggested again for 3 days after a message. |
| **Retailer replies** | A WhatsApp reply such as "cancel", "nahi chahiye" or "ruk jao" flags the shop's latest open order with a red banner. It never cancels automatically; the owner decides. |

`data/seed.json` plus a deterministic generator (`generateHistory` in `src/store.js`) give each synthetic shop about 5 weeks of delivered orders, so the reorder rhythm is visible in the demo. History orders are kept out of the Inbox.

When Bedrock is off or fails, a **rule-based Urdu/Hindi/Punjabi parser** (`src/parser.js`) takes over. It handles Devanagari, Urdu script and Roman Urdu, fuzzy brand spelling, units and number words, so the demo never dead-ends.

## Quick start (offline, 2 minutes)

```bash
npm install
cp .env.example .env      # leave everything off for offline mode
npm start                 # http://localhost:3000
npm test                  # parser checks on 7 synthetic orders (Roman Urdu, Urdu script, Devanagari)
npm run test:aws          # full AWS path with mocked clients: S3 → Transcribe → Bedrock → DynamoDB → approve
npm run test:lambda       # Lambda handler with Function URL events (PIN, uploads, binary audio, webhook)
```

Synthetic voice notes for testing live in `samples/` (robot voice made with espeak-ng; regenerate them with `scripts/make-samples.sh`). Upload one on *Naya order → Audio file*. Real human voice notes give a better demo.

Open **Naya order → Likh kar**, tap a sample and send it. Then review and approve it in the Inbox. Offline mode uses a local JSON store.

**Sending on WhatsApp (no Twilio needed):** after an order is approved, a green **Send on WhatsApp** button opens the owner's own WhatsApp (app on phone, WhatsApp Web on computer) with the Urdu confirmation already typed; the owner presses send. Reminders work the same way, and each shop page has a **Chat on WhatsApp** button. Nothing is sent without the owner pressing send. Twilio (automatic inbound voice notes) is optional and planned for later.

**Catalog:** owners can add, edit, search and delete products (name, unit, price, pieces per carton, stock, other names customers use). New products are understood in orders immediately.

## Turn on AWS

1. **Credentials**: run `aws configure` with an IAM user/role that has the policy below. Use region `us-east-1` (or any region with Transcribe + Bedrock).
2. **Bedrock model access**: in the Bedrock console, enable an Anthropic Claude model. Put its id (or cross-region inference profile id) in `BEDROCK_MODEL_ID`.
3. Edit `.env`:
   ```
   STORE=dynamo
   S3_BUCKET=awaaz-order-<yourname>-2026
   USE_TRANSCRIBE=true
   TRANSCRIBE_LANGUAGE=hi-IN
   TRANSCRIBE_VOCABULARY=awaaz-vocab     # optional
   USE_BEDROCK=true
   ```
4. `npm run setup-aws`: creates the private bucket, the DynamoDB table (on-demand) with synthetic seed data, the optional vocabulary, and pings Bedrock.
5. `npm start`. The header chips show which services are live.

**Test speech recognition first.** Record 5 voice notes on *Naya order → Voice note* and read the transcripts. If hi-IN struggles with a speaker, try `TRANSCRIBE_LANGUAGE=pa-IN`, or type over the transcript on the review screen ("Text theek karein").

<details><summary>Minimal IAM policy</summary>

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject", "s3:ListBucket", "s3:CreateBucket", "s3:PutBucketPublicAccessBlock"],
      "Resource": ["arn:aws:s3:::YOUR_BUCKET", "arn:aws:s3:::YOUR_BUCKET/*"] },
    { "Effect": "Allow", "Action": ["dynamodb:Query", "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:CreateTable", "dynamodb:DescribeTable"],
      "Resource": "arn:aws:dynamodb:*:*:table/awaaz-order" },
    { "Effect": "Allow", "Action": ["transcribe:StartTranscriptionJob", "transcribe:GetTranscriptionJob", "transcribe:CreateVocabulary", "transcribe:GetVocabulary"], "Resource": "*" },
    { "Effect": "Allow", "Action": ["bedrock:InvokeModel"], "Resource": "*" }
  ]
}
```
</details>

## Connect real WhatsApp (Twilio sandbox)

1. Create a Twilio account → Messaging → *Try it out* → *Send a WhatsApp message*. From each demo phone, send the `join <code>` message to the sandbox number.
2. Expose your server over https, for example `npx cloudflared tunnel --url http://localhost:3000` or `ngrok http 3000`, or deploy to EC2 (below).
3. In the sandbox settings, set **When a message comes in** to `https://YOUR_URL/webhooks/whatsapp` (POST).
4. Put `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `PUBLIC_URL` in `.env` and restart.
5. Send a voice note. It appears in the Inbox. Approving it sends the Roman Urdu confirmation back to that phone.

## Deploy on AWS Lambda (free-tier friendly, recommended)

This is the version deployed for the hackathon. It runs **one Lambda function behind an https Function URL**, with **S3** for voice notes and **DynamoDB** for data. It works on the AWS Free plan. Bedrock usage is paid from the plan's credits, and https lets the browser use the microphone.

In **AWS CloudShell**:
```bash
git clone https://github.com/Saadia-Asghar/awaazorder.git && cd awaazorder
bash infra/deploy-lambda.sh 4826                       # your owner PIN; region = CloudShell's region
```
The default model is **Amazon Nova 2 Lite** (`global.amazon.nova-2-lite-v1:0`), which needs no model-access form. To use Claude instead, submit Anthropic's use-case form in the Bedrock console once, then run `bash infra/deploy-lambda.sh <PIN> au.anthropic.claude-haiku-4-5-20251001-v1:0`.
The script prints the App URL and the Twilio webhook URL.

**Speech-to-text on accounts without Transcribe:** some Free-plan accounts block Amazon Transcribe. The app then transcribes in the browser with Chrome's Web Speech API (Urdu ur-PK, Hindi hi-IN, Punjabi) while recording, and still stores the audio in S3 as proof. On a normal account, set `USE_TRANSCRIBE=true` (an `infra/lambda.yaml` parameter) to transcribe server-side, which also covers WhatsApp voice notes.

## Deploy on EC2 with CloudFormation

`infra/cloudformation.yaml` creates a private encrypted S3 bucket (transcripts expire after 30 days), the DynamoDB table, a least-privilege IAM role, and a t3.small EC2 instance. The instance clones this repo, seeds the synthetic data and runs the app on port 80 under systemd.

```bash
aws cloudformation deploy --region us-east-1 --stack-name awaaz-order \
  --template-file infra/cloudformation.yaml --capabilities CAPABILITY_IAM \
  --parameter-overrides OwnerPin=4826 TwilioAccountSid=ACxxx TwilioAuthToken=xxx
aws cloudformation describe-stacks --stack-name awaaz-order --query "Stacks[0].Outputs"
```
Wait about 3 minutes after the stack finishes, then open `AppUrl` and enter your PIN. Paste `WhatsAppWebhookUrl` into the Twilio sandbox. Enable Bedrock model access in that region first. Browsers only allow microphone recording on https or localhost, so record from a local run or a cloudflared https tunnel; WhatsApp voice notes work fine over http.

## Accounts, demo and languages

- **Intro:** the app opens with the logo, then asks for **اردو / Urdu** or **English**. The whole dashboard switches, and Urdu is right-to-left. The language toggle stays in the top bar.
- **Try demo:** visitors get the shared **demo shop** with sample data (5 weeks of history, reminders, udhaar) and no password.
- **Sign up / Sign in:** with an email or Pakistani mobile number (03xx…) and a password. Each account is its **own shop with separate data**. DynamoDB keys are prefixed per account, and the demo shop uses the original keys. A new shop starts with a sample catalog and sample retailers it can edit.
- **Security:** passwords are hashed with scrypt, sessions use HMAC-signed tokens (7 days, demo 1 day), repeated wrong passwords are slowed down, and every API call checks the token.
- WhatsApp webhook messages go to the demo shop by default (`WEBHOOK_TENANT` env to change).

## Owner PIN (older versions)

Replaced by accounts. The `OwnerPin` CloudFormation parameter is still required by the template but is no longer used for sign-in. The Twilio webhook stays open and can be locked further with `VALIDATE_TWILIO_SIGNATURE=true`.

## Deploy on EC2 by hand

```bash
# Amazon Linux 2023, t3.small, attach an IAM role with the policy above, open port 3000 (or put it behind a load balancer/https)
sudo dnf install -y nodejs git
git clone <your repo> && cd awaaz-order && npm ci
cp .env.example .env && nano .env
npm run setup-aws
nohup npm start > app.log 2>&1 &
```
A `Dockerfile` is included for App Runner/ECS if you prefer containers.

## Architecture

```
Retailer (WhatsApp) → Twilio sandbox → POST /webhooks/whatsapp (Express on EC2/local)
   → S3 (audio, kept as proof) → Amazon Transcribe hi-IN (+ vocabulary)
   → Amazon Bedrock (Claude, catalog-grounded JSON) ⟶ fallback: rule parser
   → DynamoDB (products, nicknames, retailers, orders, audit, messages)
   → Owner dashboard (mobile web) → APPROVE → Twilio send → Retailer
```

- **Single-table DynamoDB**: `pk` = collection, `sk` = id, `data` = the record.
- **Server**: one Node/Express app (`server.js`) serving the API, the webhook and the static dashboard (`public/`, no build step).
- **Order states**: received → transcribing → parsed / needs_review → approved → confirmed → packed → delivered (or cancelled). Each change writes an audit row (actor, time, edits, learned nicknames).

## Responsible design

- **A human approves every risky action** (hackathon rule 3). Nothing with items or prices reaches a retailer until the owner taps Approve and confirms the exact message. Cancelling an order also asks for confirmation. The only automatic message is a fixed "order received" receipt.
- **Approve is blocked** while any line has no product, a zero quantity or a stock shortfall.
- **Original audio is kept** with every order for disputes, and the full audit trail is visible on each order.
- **Bedrock can only pick catalog ids.** Unknown ids become red lines that a person must fix.
- **Owner PIN** protects the dashboard on a public URL.
- **All data is synthetic** and labelled in the UI banner, the seed file and on every challan and message.

## 3-minute demo script

1. **Problem (30 s):** 40 voice notes a night, orders copied by hand, disputes.
2. **Live (75 s):** send a voice note from a phone (or use *Naya order*). It lands in the Inbox. Open it: audio, transcript, 3 green lines and 1 yellow. Fix the yellow line; the toast shows "Naye naam yaad: tapal danedar". Approve: the dialog shows the exact message, then the phone receives it.
3. **Learning (15 s):** send the same product again and it comes back green from memory.
3b. **Growth (20 s):** open *Reminders*: "5 shops due, Rs 3.2 lakh waiting". Approve one reorder nudge and one udhaar reminder.
4. **Unscripted (30 s):** a judge records their own order.
5. **Why us (30 s):** the funded marketplaces tried to replace the wholesaler; we equip him. Show the AWS chips, *Today* metrics (minutes to approve, lines approved without edits, nicknames learned) and the pick list.

## Project layout

```
server.js            API, Twilio webhook, static files
src/orders.js        lifecycle, pricing/stock, approval gate, alias learning, stats, pick list
src/nudges.js        reorder rhythm, udhaar reminders, payments (owner-approved sends)
src/parser.js        Urdu/Hindi/Punjabi rule parser, Devanagari→Roman, units, numbers, fuzzy matching
src/ai.js            Bedrock Converse extraction
src/transcribe.js    S3 audio + Transcribe jobs
src/twilio.js        WhatsApp send, media download, signature check
src/store.js         local JSON or DynamoDB single-table store
public/              mobile-first dashboard (Inbox, Review, Naya order, Pick list, Reminders, Catalog, Today)
data/seed.json       SYNTHETIC catalog (40 products), nicknames, 12 retailers
scripts/setup-aws.js one-time AWS setup
scripts/smoke-test.js parser tests
scripts/aws-mock-test.js mocked end-to-end AWS test
scripts/make-samples.sh synthetic voice-note samples
infra/lambda.yaml    Lambda + Function URL + S3 + DynamoDB (free-tier friendly)
infra/deploy-lambda.sh one-command deploy from CloudShell
infra/cloudformation.yaml EC2 alternative
lambda.js            Lambda entry point (serverless-http)
SUBMISSION.md        Google Form text, video shot list, judge Q&A
```

## Known limits

- Transcribe has no Urdu model, so hi-IN is a workaround. Accuracy varies with speaker and noise, which is why the owner always sees the audio and can retype.
- Batch transcription takes about 10–30 s per note. Streaming would make it faster.
- The Twilio sandbox only reaches phones that have joined it. Production needs a WhatsApp Business sender.
- Runs as one server (EC2/local), not Lambda.
