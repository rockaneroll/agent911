# Agent911

**An interruptible fraud alert for cards, subscriptions and agent payments.**

## Inspiration

Imagine giving a travel agent a $250 limit and seeing an $850 alert. Before you approve anything, you want to know which agent booked the flight and how the fare changed. A yes-or-no text message leaves those questions unanswered.

## What it does

Agent911 holds a suspicious charge while the owner asks questions. In the travel example, an untrusted checkout instruction changed the fare. Ask “How far over the limit?” and the answer is $600. Say “Stop talking” to pause the alert. Say “Freeze the payment” to revoke the agent’s AP2 / x402 mandate, block the merchant and roll back the pending settlement in the local ledger.

The same conversation can stop a $420 purchase at a new store or explain a $199 annual renewal after a free trial. Approval takes a separate passphrase. The resulting signed record captures the decision and a digest of the redacted conversation.

## How it works

Twilio ConversationRelay carries speech and interruption events over a WebSocket. A TypeScript controller handles immediate actions, verification and timeouts. An optional model can answer open questions in live mode. Only the controller can change settlement. The browser verifies an Ed25519 signature before exporting evidence.

## The hardest part

“Stop talking” and “stop that payment” share a verb. They need different outcomes. Agent911 separates playback controls from payment decisions and keeps follow-up questions available during verification. Asking about the merchant and past invoices preserves both passphrase attempts.

## What we learned

A caller needs time to think even in an emergency. The same hold can survive an interruption and several questions while still failing closed if the call drops. Both paths are reproducible in the browser.

## Try it

Open Agent911.html in the review bundle for three pre-signed examples with two outcomes each. For the full simulator, follow the repository quickstart. Choose **Inbound hotline rehearsal**, press **3**, interrupt and ask which agent made the booking. Press **1** to freeze. Look up the receipt and verify the signature.

The video uses a local simulation and English voiceover. All charges are fictional. No money moves and the rehearsal makes no telephone call.

## What comes next

A supervised phone trial would measure interruption timing over a carrier. Issuer and wallet integrations would need durable settlement state, stronger caller verification and independent custody of signing keys.

[Apache-2.0 source](https://github.com/rockaneroll/agent911)
