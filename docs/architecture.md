# How Agent911 makes a decision

[Quickstart](../README.md) · [Recording plan](demo-script.md)

## Two ways to reach the same hold

```mermaid
flowchart TD
  O[outbound_single] --> R[Risk interceptor]
  R --> H[Pending hold]
  H --> D[Single outbound call]
  I[inbound_demo] --> W[Signed voice webhook]
  D --> W
  W --> T[Twilio ConversationRelay]
  T <-->|Signed upgrade and bound setup| S[WebSocket orchestrator]
  S -->|Inbound only| P[Scenario menu]
  P --> L[Isolated demo hold]
  L --> C[Deterministic safety core]
  S --> C
  C -->|Topics and facts| B[VoiceBrain]
  B -->|Optional| M[Streaming model]
  M -->|Speech tokens| S
  B -->|Local answers| S
  C -->|Freeze or failure| F[AP2 / x402 reverse circuit breaker]
  C -->|Verified second turn| A[Voice-Signed Mandate]
  F --> E[Signed decision]
  A --> E
```

**Outbound.** [The live entry point](../src/live.ts) creates one synthetic charge, signs the example mandate when applicable, and starts the listener before requesting a call. It requires a live permission flag, restricts the destination to the configured recipient and accepts only the returned call ID. The request times out after eight seconds with no retry. Network or response errors trigger local rollback.

**Inbound.** [The hotline](../src/inbound.ts) accepts only inbound requests for its configured number. A reservation lasts 30 seconds. The signed WebSocket setup consumes the grant for that call ID. The interruptible menu then allows 30 seconds to select a scenario. A final voice turn or DTMF selects the case and allocates a fresh ledger, signing key and transaction ID. Each simulated call is isolated. A disconnect before selection closes the menu without creating a payment.

**Browser.** [Mission Control](../src/simulator.ts) runs a separate loopback server. It sends local setup, prompt, interrupt and digit frames through the same conversation logic. Simulator-only state and cancellation frames stay off live sockets. The browser never places a call or connects to an external model.

## Speech and authority

[The orchestrator](../src/conversation.ts) streams interruptible text and handles a caller interruption by cancelling the queued greeting and aborting active generation through an `AbortController`. Interim recognition cannot authorize a charge. The [dialogue module](../src/brain.ts) classifies each completed turn locally.

| Intent | Result |
| --- | --- |
| `freeze_now` | Freeze immediately, including while confirming. DTMF 1 has the same effect after selection. |
| `request_approval` | Ask for a separate passphrase turn. A fixed-length hash comparison checks it in constant time. |
| `answer_context` | Select merchant, history, amount, instrument, risk or help facts. Follow-ups can reuse the previous topic. |

Live streaming uses Chat Completions, Messages or GenerateContent over server-sent events. The request includes only the topic list, previous topic and fictional facts. Caller text, secrets, contact information and signing material are excluded. The adapter treats model output as speech. It cannot call the ledger, interpret a passphrase or authorize a transfer. Generation errors, empty responses and the 3.5-second deadline fall back to local facts. An explicit interruption suppresses fallback so a stale answer cannot overwrite the caller's new turn.

## State and evidence

The [ledger](../src/ledger.ts) tracks cents as integers. A held charge starts at `PENDING_HOLD` and enters `CALLING` when the verification session begins. A successful separate passphrase turn yields `APPROVED_VOICE_MANDATE`. A freeze yields `REVOKED_CIRCUIT_BREAKER`. Two failed attempts, transport failure, disconnect or a deadline of **120 seconds** closes an undecided hold as `EXPIRED_FAIL_CLOSED`. A terminal state cannot be reversed by a later callback.

For a blocked decision the ledger rolls back the pending settlement, blocks the merchant and, where applicable, blocks the card or revokes the mandate ID locally. A trial renewal produces a cancellation record. The signed AP2/x402 example models a wallet enforcing a ceiling. An external payment processor would need its own enforcement adapter.

The decision contains facts, action, timestamp, reason, readable summary and a SHA-256 digest of the redacted transcript, time and decision. Signing and validation precede settlement changes. Ed25519 signs the UTF-8 bytes of `JSON.stringify(packet.data)`. Preserve property order. The browser verifies against the session key received at the start of the hold and checks the decision and transaction ID. A downloaded key alone cannot establish provenance. A server signature records the decision without proving speaker identity.

## Boundaries and limits

[The relay](../src/relay.ts) validates the public URL, signed form values, account and WebSocket handshake. Invalid signatures, mismatched calls and unauthorized receipt reads receive **403**. The listener caps live webhooks and socket upgrades separately at twelve attempts per minute. The hotline caps pending and connected sessions at three. Exceeding a cap returns **429**.

An inbound decision includes a spoken, random 12-digit receipt code. Send it as a Bearer credential to the read-only status or evidence endpoint. Before a decision, evidence returns **409**. Both responses disable caching. The service omits phone numbers, provider call IDs, grants, phrases and transcripts from receipt responses. Twelve failed lookups block reads for the rest of that process's one-minute window. The call entry and receipt expire ten minutes after reservation. These safeguards are per process and reset on restart. Retain a separately trusted key if evidence must outlive the session.
