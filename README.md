# Agent911

A stolen card, a forgotten trial or a hijacked shopping agent can move money before the owner sees a yes-or-no text alert. Agent911, the KarPak × DoWhat safety layer, holds the charge and calls through Twilio ConversationRelay so the owner can interrupt, question the amount and trigger a **Reverse Circuit Breaker** or confirm a **Voice-Signed Mandate** with a passphrase.

[Architecture and trust boundaries](docs/architecture.md) · [Demo script](docs/demo-script.md) · [Apache-2.0](LICENSE)

## Try it offline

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

Open [Mission Control](http://127.0.0.1:9110). Choose **03 · Agent Pay**. During the first ten seconds, select **Which agent?** to interrupt, then say “No way, stop that right now!” or press **1**. In the audit log select **Verify Ed25519 Signature** and download the signed evidence.

| Scenario | Ask | Effect of Freeze |
| --- | --- | --- |
| 01 · Card fraud · $420 | “Have I paid Atlas Supply before?” | Block the card and merchant |
| 02 · Stealth renewal · $199 | “What is my billing history?” | Record the Nimbus Studio cancellation and block the merchant |
| 03 · Agent Pay · $850 | “How far over the limit?” | Revoke Voyager's $250 mandate and roll back the held booking |

For the approval path, start another scenario, choose **Approve**, then submit the simulator phrase `blue harbor` separately. Two failed attempts freeze the payment. Each new scenario has an independent ledger. Reset or reload clears the tab's audit log.

The microphone requires local English recognition, permission and a supported browser. Sound playback needs a local English voice. Typed prompts, shortcuts and buttons work without audio. The acoustic strip illustrates relay activity. Interrupt timing measures local cancellation, while breaker timing measures the round trip to the decision. Neither measures carrier latency.

## How a charge moves

```mermaid
flowchart LR
  R[Risk interceptor] --> H[Pending hold]
  H --> C[Interruptible voice session]
  C --> Q[Scoped context questions]
  Q --> C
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

Incomplete configuration keeps streaming disabled. Only selected question topics and fictional charge facts go to the model provider. The application handles commands and passphrase verification locally. Speech recognition on a live phone call still involves Twilio and its speech providers. See [data flow and failure behavior](docs/architecture.md).

## Open core

The Apache-2.0 core includes interception, local mandate revocation, rollback, signed evidence, streaming adapters, telephone orchestration and Mission Control. `npm run check` runs types, lint, compilation, offline tests and repository hygiene. Run `npm test` after building for individual results.

A future hosted service could add 24/7 carrier operations and anti-spoofing, an issuer and wallet defense API for partners including KarPak Pay, and enterprise compliance reporting. Real enforcement would require provider integrations, durable state, trusted key custody and stronger caller authentication.
