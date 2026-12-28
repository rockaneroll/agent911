# How Agent911 makes a decision

[Quickstart](../README.md) · [Recording plan](demo-script.md)

## Call paths to the same decision engine

```mermaid
flowchart TD
  O[outbound_single] --> R[Risk interceptor]
  R --> H[Pending hold]
  H --> D[Single outbound call]
  I[inbound_demo] --> W[Signed voice webhook]
  D --> W
  W --> T[Twilio ConversationRelay]
  T <-->|Signed upgrade and bound setup| S[WebSocket orchestrator]
  S -->|Inbound| P[Scenario menu]
  X[Local rehearsal] -->|Loopback setup| P
  P --> L[Isolated demo hold]
  L --> C[Deterministic safety core]
  S --> C
  C -->|Context request| B[VoiceBrain]
  B -->|Filtered question and facts| M[Optional streaming model]
  M -->|Reply and proposed intent| V[Validate and check request]
  V -->|Speech| S
  V -->|Action request| C
  B -->|Local answers| S
  C -->|Freeze or failure| F[AP2 / x402 reverse circuit breaker]
  C -->|Verified second turn| A[Voice-Signed Mandate]
  F --> E[Signed decision]
  A --> E
```

**Outbound.** [The live entry point](../src/live.ts) creates one synthetic charge, signs the example mandate when applicable, and starts the listener before requesting a call. It requires a live permission flag, restricts the destination to the configured recipient and accepts only the returned call ID. The request times out after eight seconds with no retry. Network or response errors trigger local rollback.

**Inbound.** [The hotline](../src/inbound.ts) accepts only inbound requests for its configured number. A reservation lasts 30 seconds. The signed WebSocket setup consumes the grant for that call ID. The interruptible menu then allows 30 seconds to select a scenario. A final voice turn or DTMF selects the case and allocates a fresh ledger, signing key and transaction ID. Each simulated call is isolated. A disconnect before selection closes the menu without creating a payment.

**Local server.** [Mission Control](../src/simulator.ts) runs a separate loopback server. It sends local setup, prompt, interrupt and digit frames through the same conversation logic. Simulator-only state and cancellation frames stay off live sockets. The **Inbound hotline rehearsal** reserves a synthetic call, binds a one-use grant and reuses the inbound menu. Menu digits 1, 2 and 3 select a scenario. After selection, 1 trips the breaker. The local receipt form reads the same status and evidence routes using a Bearer header. The browser never places a call or connects to an external model.

**Public browser simulator.** [The browser adapter](../src/preview.ts) runs the conversation and scenario logic directly in the tab. It replaces the server ledger with a rehearsal of the same decisions. A fresh, non-exportable Ed25519 signing key signs each session's examples. The practice phrase is public. A valid signature demonstrates integrity within the rehearsal and cannot authenticate a caller or authorize real spending. Receipt lookup lasts up to ten minutes in the same tab and clears on reset or reload. The static site exposes no call, receipt or payment endpoints.

## Speech and authority

The public simulator plays a captioned recording only for a preview or an exact match to the fictional booking alert. For other turns it selects a local English voice or leaves the text visible. The waveform samples the recording during playback. Device speech uses start and end events, and muted turns show text activity. Interrupting cancels playback and invalidates queued sentences. Previewing never opens a hold.

[The orchestrator](../src/conversation.ts) streams interruptible text and handles a caller interruption by cancelling the queued greeting and aborting active generation through an `AbortController`. Interim recognition cannot authorize a charge. The [dialogue module](../src/dialogue.ts) classifies each completed turn locally.

| Intent | Result |
| --- | --- |
| `freeze_now` | Freeze immediately, including while confirming. DTMF 1 has the same effect after selection. |
| `request_approval` | Ask for a separate passphrase turn. A fixed-length hash comparison checks it in constant time. |
| `answer_context` | Answer questions about the merchant, amount, history, consent, instrument, risk or consequences of inaction. Follow-ups can reuse the previous topic. |

“Stop talking” pauses speech and leaves the hold intact. An explicit payment freeze takes priority. During confirmation the controller answers recognized questions locally, preserving the count of failed attempts. It checks the configured passphrase locally even if it begins with a question word.

Direct questions such as “Who charged me?” and “How far over the limit?” use the local ledger even when a model is enabled. A report of an unfamiliar charge prompts the caller to decide. A valid stream terminator can complete an answer without waiting for the connection to close.

### What the model receives

In an enabled live session, a caller question can go beyond the local topic list. The provider receives the current filtered utterance, up to three previous questions from this call, the selected topics and facts about the held charge. The adapter withholds turns above 500 characters, suspected credentials and recognized instruction overrides. It checks for configured phrase words and adjacent fragments before sending text or keeping it in history. The verification turn stays inside the controller. The application does not log provider prompts. Filters cannot remove every kind of personal information, so use fictional details throughout.

### What the model can propose

The adapter reads server-sent events from Chat Completions, Messages or GenerateContent. It validates a complete JSON object before speaking. One possible reply is shown below.

```json
{"intent":"answer_context","reply":"Voyager tried to book a flight for $850 against a $250 limit."}
```

The two required fields are a spoken `reply` and one `intent` from the table. A validated answer is sent as interruptible tokens. For action proposals, local code checks for an explicit matching request and uses the same deterministic freeze or verification path as a direct command. A model cannot sign, approve, compare credentials or change settlement. An explicit freeze or DTMF 1 aborts an outstanding request without waiting for a reply.

Empty, malformed and failed responses or the **3.5-second** deadline trigger local answers. An interrupt suppresses stale speech and fallback. Offline, “Who charged me and did I agree?” identifies the merchant and the available approval record. “Is this a scam? What happens if I do nothing?” explains the risk signal and the automatic rollback.

## State and evidence

The [ledger](../src/ledger.ts) tracks cents as integers. A held charge starts at `PENDING_HOLD` and enters `CALLING` when the verification session begins. A successful separate passphrase turn yields `APPROVED_VOICE_MANDATE`. A freeze yields `REVOKED_CIRCUIT_BREAKER`. Two failed attempts, transport failure, disconnect or a deadline of **120 seconds** closes an undecided hold as `EXPIRED_FAIL_CLOSED`. A terminal state cannot be reversed by a later callback.

For a blocked decision the ledger rolls back the pending settlement, blocks the merchant and, where applicable, blocks the card or revokes the mandate ID locally. A trial renewal produces a cancellation record. The signed AP2/x402 example models a wallet enforcing a ceiling. An external payment processor would need its own enforcement adapter.

The decision contains facts, action, timestamp, reason, readable summary and a SHA-256 digest of the redacted transcript, time and decision. Signing and validation precede settlement changes. Ed25519 signs the UTF-8 bytes of `JSON.stringify(packet.data)`. Preserve property order. The browser verifies against the session key received at the start of the hold and checks the decision and transaction ID. A downloaded key alone cannot establish provenance. A server signature records the decision without proving speaker identity.

### Evidence in the browser

The simulator checks the audit signature before export. Receipt lookup also compares the decision and amount with the status response. For a receipt already shown in this tab, it checks the transaction ID recorded at the decision and the public key received when the hold began. After reset or on another tab, the two receipt responses share the same server trust boundary.

The [walkthrough builder](../scripts/walkthrough.ts) creates six pre-signed examples in `dist/Agent911.html`. Only sample records and public keys travel with the file. Signature checks can detect changes to a sample against its included key. To establish the origin of the file itself, compare its checksum with an independently trusted copy. The walkthrough has no signing capability.

## Boundaries and limits

[The relay](../src/relay.ts) validates the public URL, signed form values, account and WebSocket handshake. Invalid signatures, mismatched calls and unauthorized receipt reads receive **403**. The listener caps live webhooks and socket upgrades separately at twelve attempts per minute. The hotline caps pending and connected sessions at three. Exceeding a cap returns **429**.

An inbound decision includes a spoken, random 12-digit receipt code. Send it as a Bearer credential to the read-only status or evidence endpoint. Before a decision, evidence returns **409**. Both responses disable caching. The service omits phone numbers, provider call IDs, grants, phrases and transcripts from receipt responses. Twelve failed lookups block reads for the rest of that process's one-minute window. The call entry and receipt expire ten minutes after reservation. These safeguards are per process and reset on restart. Retain a separately trusted key if evidence must outlive the session.
