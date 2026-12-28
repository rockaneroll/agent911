# Agent911

A stolen card, a forgotten trial or a hijacked shopping agent can move money before the owner sees a yes-or-no text alert. Agent911, the KarPak × DoWhat safety layer, holds the charge and calls through Twilio ConversationRelay so the owner can interrupt, question the amount and trigger a **Reverse Circuit Breaker** or confirm a **Voice-Signed Mandate** with a passphrase.

[Open the browser simulator](https://rockaneroll.github.io/agent911/) · [Guided walkthrough](https://rockaneroll.github.io/agent911/walkthrough.html) · [Documentation](https://rockaneroll.github.io/agent911/docs/)

## Try a hold in your browser

Select **Preview voice** to hear the booking alert with synchronized captions before starting a case. For an interactive call, turn on sound before selecting **Agent Pay**. The opening uses the same recording. Other lines use an installed English voice when available.

Choose **Agent Pay**, interrupt with “Which agent?” and press **1** to freeze the $850 booking. Verify the signature in the audit log. To try approval, choose **Stealth renewal**, select **Approve** and enter the public practice phrase `blue harbor` in a separate turn.

The public simulator signs fictional decisions in your tab. It uses no phone line or payment service. Reset or reload clears its receipts. Use a current browser with Ed25519 support, or try the guided walkthrough. Select **Download for offline use** in the simulator to save the walkthrough as a single file.

[Architecture and trust boundaries](docs/architecture.md) · [Judge access](docs/judge-access.md) · [Demo script](docs/demo-script.md) · [Project entry](docs/devpost.md) · [Submission checklist](docs/submission-checklist.md) · [Apache-2.0](LICENSE)

## Try it offline

**No installation.** In the review bundle, open `Agent911.html` directly in a current Chromium browser. Pick **Agent Pay**, ask the suggested question, press **1** and select **Verify signature**. The file contains six pre-signed outcomes for three fictional charges. It works offline without a microphone or server. For free-form questions, interruptions and fresh decisions, run the full simulator below.

**From source.** After installing dependencies, `npm run build` creates `dist/Agent911.html`. The local console also offers this file under **Offline walkthrough**. GitHub Pages publishes only `dist/site/` after the checks on `main` pass. The live listener runs separately.

### Run the simulator

From the repository root, use [nvm](https://github.com/nvm-sh/nvm) to install the Node.js **26.15.1 LTS** release pinned in `.nvmrc`. Alternatively, install that exact release from [Node.js](https://nodejs.org/dist/v26.15.1/) and start at the version check below.

```sh
nvm install
nvm use
node --version
npm ci --ignore-scripts
node_modules/.bin/playwright install chromium --only-shell
npm run check
npm start
```

Expect `v26.15.1`. Initial installation downloads the runtime, locked packages and Chromium. After installation the checks and browser simulator work offline, without credentials. On a minimal Linux system install the [Chromium system dependencies](https://playwright.dev/docs/browsers#install-system-dependencies) first.

Open [Mission Control](http://127.0.0.1:9110) and select **Inbound hotline rehearsal**. The local menu places no call. Enable sound to hear the greeting, or follow the transcript.

1. Say “three”, type it or press **3** to simulate an $850 Agent Pay booking. The three selector keys also start individual scenarios directly from standby.
2. In the first ten seconds, interrupt with **Which agent?** Ask “How far over the limit?” Voyager tried to spend $600 more than its signed mandate allows.
3. Say “No way, stop that right now!” or press **1** during the hold. The local ledger revokes the mandate, blocks the merchant and rolls back settlement.
4. Select **Verify Ed25519 Signature** in the audit log. After a rehearsal, choose **Look up receipt** to read the decision with the private 12-digit code and download the signed packet.

Use `npm run dry-run` to check the live listener with temporary local fixtures, including missing credentials and signed relay requests. The [judge access guide](docs/judge-access.md) covers the service template, TLS routes and private access options.

| Scenario | Ask | Effect of Freeze |
| --- | --- | --- |
| 01 · Card fraud · $420 | “Have I paid Atlas Supply before?” | Block the card and merchant |
| 02 · Stealth renewal · $199 | “What is my billing history?” | Record the Nimbus Studio cancellation and block the merchant |
| 03 · Agent Pay · $850 | “How far over the limit?” | Revoke Voyager's $250 mandate and roll back the held booking |

Try “Stop talking” or “Let me think” to pause and “Go on” to hear the last explanation again. During approval, “Okay” and pauses leave the attempt count unchanged. An explicit “Freeze the payment” or **1** still blocks the payment immediately.

For the approval path, start another scenario and choose **Approve**. Ask “Who charged me?” and “What is my billing history?” without spending either attempt. Then submit the simulator phrase `blue harbor` separately. Two failed attempts freeze the payment. Each new scenario has an independent ledger. Reset or reload clears the tab's audit log.

The microphone requires local English recognition, permission and a supported browser. Sound playback needs a local English voice. Typed prompts, shortcuts and buttons work without audio. The acoustic strip illustrates relay activity. Interrupt timing measures local cancellation, while breaker timing measures the round trip to the decision. Neither measures carrier latency.

## How a charge moves

```mermaid
flowchart LR
  R[Risk interceptor] --> H[Pending hold]
  H --> C[Interruptible voice session]
  C --> Q[Caller question and held charge]
  Q --> V[Validated reply or local fallback]
  V --> C
  C -->|Freeze or fail closed| B[Block and roll back]
  C -->|Approve then verify| M[Voice-Signed Mandate]
  B --> E[Signed evidence]
  M --> E
```

The demo keeps keys, blocklists and settlement state **in memory**. The AP2/x402 model enforces a local signed ceiling and rejects revoked mandate IDs. All charges are fictional. Decisions affect only the local ledger. External banks, merchants, wallets and subscription providers receive no instructions.

## Optional live telephony

**A live trial can incur charges.** Use a consenting test participant, a voice-capable Twilio number, fictional details and a fresh demo phrase. Complete [ConversationRelay onboarding](https://www.twilio.com/docs/voice/conversationrelay/onboarding) and check destination permissions. Twilio excludes [Turn Detection](https://www.twilio.com/docs/voice/twiml/connect/conversationrelay) from PCI workflows. Keep real card data out of the call. [HD Audio](https://www.twilio.com/en-us/changelog/twilio-voice-is-rolling-out-hd-audio) depends on the carrier. Confirm the HD Audio tag in Voice Insights during a trial.

Route HTTPS `POST /voice` and WSS `/relay` from one TLS domain to the live loopback port. Preserve the form body, WebSocket upgrade and `X-Twilio-Signature`. For inbound receipt access, also route the two read-only GET paths below, preserving the authorization header. Suppress request bodies, authorization headers and TwiML responses in proxy logs.

Supply these settings through a secret manager for the live process only.

| Setting | Required value |
| --- | --- |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | Matching account and token for signature checks |
| `TWILIO_PHONE_NUMBER` | Authorized voice number in E.164 format |
| `PUBLIC_WSS_URL` | A lowercase address such as `wss://voice.example/relay`, without port, credentials or query |
| `VOICE_PASSPHRASE` | Four to twelve lowercase English words, single spaces, 16–128 characters. Exclude command words such as freeze, stop, approve or revoke. Share a temporary phrase privately for the approval exercise. |
| `PORT` | Optional. Defaults to 9111 live and 9110 offline. |

### Judge hotline · inbound_demo

Set `LIVE_MODE=inbound_demo` and `ALLOW_LIVE_INBOUND=yes`. Leave outbound permission unset. With costs authorized, start `npm run live` and configure the number's incoming voice webhook to POST to `https://voice.example/voice`, replacing the example domain.

Dial the line and say or press **1**, **2** or **3** to select a scenario. Once a charge is held, **1** always freezes it. Interrupt with a question, freeze or approve, and listen for a private **12-digit** receipt code. No outbound call is made. Three calls can be reserved or connected at once per process.

For **10 minutes from the signed webhook**, use the code without spaces as a Bearer credential on the same HTTPS origin. `GET /demo/status` returns the decision and session public key. `GET /demo/evidence` downloads signed JSON after a decision. Keep the code out of URLs, shell history and recordings. Twelve failed lookups in a minute temporarily block all receipt reads on that process.

### Single outbound trial · outbound_single

`LIVE_MODE=outbound_single` is the default. Set a distinct, consenting `OWNER_PHONE_NUMBER` in E.164 format and enable `ALLOW_PAID_CALL=yes` only for the authorized invocation. **Running `npm run live -- agent` places one paid call.** Other choices are `card` and `renewal`. The command supplies its own webhook URL and prints the signed decision on completion. A network timeout may leave a request processing at the provider. Check call records before trying again.

After a trial, stop the listener, remove temporary routing and permissions, restore the previous webhook and discard the test phrase.

### Optional streamed replies

The offline simulator always uses local dialogue. For either live mode, leave all three settings unset for local answers. Supplying all three enables potentially billable provider requests.

| Setting | Purpose |
| --- | --- |
| `LLM_PROVIDER` | Choose `openai`, `anthropic` or `gemini` |
| `LLM_API_KEY` | Credential for that provider |
| `LLM_MODEL` | A streaming model ID supported by the selected API |

Incomplete configuration keeps streaming disabled. With a model enabled, the provider can answer the **caller’s question** from filtered wording, up to three recent questions and fictional charge facts. A constrained reply can propose a freeze or request verification. The deterministic controller checks the request, takes explicit freezes immediately and requires a separate passphrase turn for approval. Invalid replies or a 3.5-second timeout fall back to local answers.

Passphrase turns stay out of model requests. The filter also withholds suspected credentials in ordinary questions. Keep personal information out of the demo. Live speech recognition involves Twilio and its speech providers. Review the [data flow and failure behavior](docs/architecture.md) before enabling a provider.

## Open core

The Apache-2.0 core includes interception, local mandate revocation, rollback, signed evidence, streaming adapters, telephone orchestration and Mission Control. `npm run check` runs types, lint, compilation, offline tests and repository hygiene. Run `npm test` after building for individual results.

A future hosted service could add 24/7 carrier operations and anti-spoofing, an issuer and wallet defense API for partners including KarPak Pay, and enterprise compliance reporting. Real enforcement would require provider integrations, durable state, trusted key custody and stronger caller authentication.
