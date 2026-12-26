# Agent911

Card fraud, stealth renewals and hijacked shopping agents can outrun a yes-or-no text alert that gives the owner no way to question the charge. Agent911, the KarPak × DoWhat safety layer, holds a suspicious payment and calls through Twilio ConversationRelay so the owner can interrupt, ask for details, then trigger a **Reverse Circuit Breaker** or confirm a **Voice-Signed Mandate** with a passphrase.

## Run Mission Control

Use Node.js **26.15.1 LTS** and npm. The first installation needs network access to fetch the locked packages and Chromium.

```sh
npm ci --ignore-scripts
node_modules/.bin/playwright install chromium --only-shell
npm run check
npm start
```

Open [Mission Control](http://127.0.0.1:9110). The initial $850 charge is a preview. Each scenario starts an isolated call and ledger. The audit log stays in the tab until you reset or reload.

| Select | Interrupt and ask | Say “Freeze” to see |
| --- | --- | --- |
| Card fraud · $420 | “Have I paid Atlas Supply before?” | Card and merchant blocked, signed dispute evidence |
| Auto-renewal · $199 | “When did Nimbus Studio bill me?” | Free trial history, renewal cancellation record and merchant block |
| Agent Pay · $850 | “Wait, which agent triggered this?” | Voyager's $250 authorization revoked, merchant blocked and pending settlement rolled back |

Try interrupting in the first ten seconds. Press **1** outside the input to freeze immediately. In the input, submit **1** or type a command. To authorize the held amount, choose **Approve** and submit the demo passphrase `blue harbor` as a separate turn. Two failed attempts freeze the payment. Download the signed JSON from **Audit log** before resetting.

**Sound off** toggles local English speech playback. The microphone requires browser support for on-device recognition, permission and an installed English language pack. Typed turns and buttons use the same session when speech is unavailable. The waveform illustrates activity. It does not measure microphone audio.

## Architecture

```mermaid
flowchart LR
  A[Card, renewal or agent intent] --> R[Risk interceptor]
  R --> H[Pending hold]
  H --> S{Call transport}
  S --> B[Local browser simulator]
  S --> T[Twilio outbound call]
  T --> W[Signed webhook and WebSocket]
  B --> C[ConversationRelay session]
  W --> C
  C --> D{Decision}
  D -->|Approve and verify| V[Voice-Signed Mandate]
  D -->|Freeze or fail closed| F[Block, revoke and roll back]
  V --> E[Signed evidence]
  F --> E
```

- [Ledger](src/ledger.ts) uses integer cents, verifies the signed spend ceiling and deduplicates transaction IDs. A payment moves from `PENDING_HOLD` to `CALLING` and then to `APPROVED_VOICE_MANDATE`, `REVOKED_CIRCUIT_BREAKER` or `EXPIRED_FAIL_CLOSED`. A freeze can also stop a hold before the call connects. Terminal decisions are final.
- [Session](src/conversation.ts) sends interruptible text tokens, cancels queued speech and answers from the held charge. Only final speech turns can confirm a payment. DTMF 1 freezes it. A disconnect, transport error or two-minute deadline closes an undecided hold without release.
- [Evidence](src/ledger.ts) includes the charge, decision, timestamp, reason, readable summary and SHA-256 digest of the redacted conversation, timestamp and action. Ed25519 signs the serialized decision data. The passphrase is withheld. A voice approval authorizes this charge only.
- [Verification](scripts/check.ts) runs type checking, lint, compilation, offline tests and a repository scan. Run `npm test` after building for individual results. Tests use loopback WebSockets, simulated dialing and Chromium at desktop and mobile widths.

**Trust boundary.** The demo keeps keys, blocklists and settlement state in memory. The AP2/x402 example models a wallet enforcing a signed limit and refusing a revoked mandate ID. Effects stay in the local ledger. No bank, external wallet, subscription provider or payment network receives instructions. A new simulation starts with fresh state.

Use `verifyPacket(packet, trustedPublicKey)` with a separately trusted key. The public key inside a download helps check consistency, but a replacement file can include a different key. A passphrase and a server signature record a decision. Neither establishes the caller's biometric identity.

## Optional live Twilio call

**This command places a paid call.** Use only a consenting test recipient, fictional transaction details and a fresh test phrase. The browser simulator never dials. The live command uses one synthetic transaction and exposes no dashboard or inbound call trigger.

1. Complete [ConversationRelay onboarding](https://www.twilio.com/docs/voice/conversationrelay/onboarding) for a voice-capable number. Review the provider terms and destination permissions.
2. Route HTTPS `POST /voice` and WSS `/relay` on the same TLS domain to the loopback listener on port 9111. Preserve the request body, WebSocket upgrade and `X-Twilio-Signature` header. The outbound request supplies its own callback URL.
3. Inject the following variables into the live process using a secret manager. Keep credentials out of files and shell history.

| Variable | Value |
| --- | --- |
| `TWILIO_ACCOUNT_SID` | Account identifier for the calling number |
| `TWILIO_AUTH_TOKEN` | Matching account token for outbound authentication and request validation |
| `TWILIO_PHONE_NUMBER` | Voice-capable caller number in E.164 format |
| `OWNER_PHONE_NUMBER` | Different, authorized E.164 destination |
| `PUBLIC_WSS_URL` | Lowercase URL such as `wss://voice.example/relay`, without credentials, port or query |
| `VOICE_PASSPHRASE` | Four to twelve lowercase English words separated by single spaces, 16–128 characters. Avoid starting with a command. |
| `PORT` | Optional listener port. Defaults to 9111 in live mode and 9110 locally. |
| `ALLOW_PAID_CALL` | Set to `yes` only for the intended invocation. Remove it immediately afterward. |

4. With the proxy ready and cost approved, run `npm run live -- agent` once. The other choices are `card` and `renewal`. There is no automatic retry. The listener binds before dialing. It checks the signed webhook against the account and outbound call ID, validates the socket signature and consumes a single-use session grant. Each endpoint permits twelve attempts per minute per process. A completed call prints its signed decision as JSON.
5. Confirm the expected call ID and result in a controlled trial. Shut down the proxy and remove temporary access when finished. A network timeout can leave the provider processing a request. Check call records before trying again.

[ConversationRelay settings](https://www.twilio.com/docs/voice/twiml/connect/conversationrelay) enable semantic Turn Detection, speech interruption and DTMF. Use synthetic data only. Twilio excludes Turn Detection from PCI workflows. [HD Audio](https://www.twilio.com/en-us/changelog/twilio-voice-is-rolling-out-hd-audio) depends on carrier negotiation. Check the HD Audio tag in Voice Insights. Call setup time and wideband audio require a real network trial.

## Open core

The Apache-2.0 core includes interception, the local mandate revocation model, rollback, evidence, voice orchestration and Mission Control. The deterministic dialogue needs no language model key.

A future hosted service could add 24/7 carrier operations and anti-spoofing, an issuer and wallet defense API for partners including KarPak Pay, and enterprise compliance reporting. Production integrations would also need durable state, trusted key custody, stronger caller authentication and provider-specific enforcement.

## License

[Apache-2.0](LICENSE)
