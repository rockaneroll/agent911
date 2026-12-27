# Try the hotline

## Open the walkthrough without installing anything

Extract the review bundle and open `Agent911.html` with a current Chromium browser. From a source checkout, run `npm run build` after dependency installation and open `dist/Agent911.html`. The **Offline walkthrough** link in the running simulator downloads the same build.

Select **Agent Pay**, ask the suggested question and press **1** to stop the booking. Select **Verify signature** before downloading. An invalid signature blocks export. Choose **Start over** to compare an approval. The six pre-signed outcomes use fictional data. The file contains public keys and fixed answers. It cannot take a call, verify a passphrase or sign a new decision.

## Inbound hotline rehearsal

Run `npm start` and open the printed loopback address. Choose **Inbound hotline rehearsal**. This simulation places no call. Turn sound on for local speech playback. Say or type “three” or press the Agent Pay selector. The other options are 1 for card fraud and 2 for a renewal. If the browser lacks on-device speech, use the input or keyboard.

Say “Stop talking” to silence the warning while the hold remains active. Interrupt with “Who charged me?” and ask “What happens if I do nothing?” Say “freeze” or press 1 during verification to roll back. For approval, request it first, ask about the merchant or billing history, then enter the displayed demo phrase in its own turn. Questions like these preserve the remaining attempts. Use **Look up receipt** to read the outcome and download the signed packet. A 12-digit code is private, expires ten minutes after reservation and works only on the originating server. A restart clears all calls and receipts.

## Access after owner approval

- **Dial in.** Request the enabled demo number privately from the owner. Dial it and follow the same spoken menu within 30 seconds. Press 1 to freeze only after selection. Listen for the receipt after the decision. Use only a disposable demo phrase supplied privately for an approved rehearsal.
- **Request a callback.** Provide a consenting judge's destination privately, the preferred time and one scenario. The owner can authorize a single outbound call with the separate outbound procedure in the [setup guide](../README.md). There is no public dial endpoint. Never post a number, phrase or receipt in an issue, video or URL.
- Without an enabled line use the local rehearsal. It never routes to a real number or model.

## Local deployment checks

Run `npm run dry-run` after installing the pinned dependencies. This offline check starts the live entry point without secrets and expects refusal. A separate loopback listener uses temporary placeholders and locally signed requests to exercise the webhook, WebSocket, receipt access and failure paths. No deployment or dialing occurs.

## Host checklist for the owner

1. After approval, stage a clean build under `/opt/agent911` on a dedicated Linux host. Use Node 26.15.1 at `/usr/bin/node`, run `npm ci --ignore-scripts`, `npm run build` and the dry run. Keep dependencies and build readable by the service. Review [the service unit](../deploy/agent911.service) before installation. It starts only the inbound listener.
2. Provision a root-only mode 0600 file at `/etc/agent911/inbound.conf` outside the source tree. Supply `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` in E.164 form, `PUBLIC_WSS_URL` as `wss://<public-domain>/relay` and `VOICE_PASSPHRASE` as 4–12 lowercase words, 16–128 characters, with no command words. Use a fresh disposable demo phrase. The service pins `LIVE_MODE=inbound_demo`. Only after approving costs and access add `ALLOW_LIVE_INBOUND=yes`. Omit model settings for deterministic answers.
3. Use one listener on loopback port 9111 behind a TLS reverse proxy. Keep GET `/healthz` internal. It returns only `ok`. Preserve the public scheme, host, path, form body and signature header for POST `/voice`. Forward the WebSocket upgrade, connection and signature headers on `/relay` without rewriting the path. Allow over 180 seconds of connection time. Forward GET `/demo/status` and GET `/demo/evidence` with the Authorization header unchanged. Disable request and response logging, caching and redirects. Deny other routes. Keep a single process for in-memory call state.
4. Only with separate approval, enable the service and attach an authorized Twilio voice number to the public HTTPS POST webhook. Confirm HTTPS and WSS reachability and ConversationRelay access before a supervised call. Send the spoken code as `Authorization: Bearer <12 digits>` on the two receipt GET paths. Check the status first and verify the signed evidence against its public key.
5. To withdraw access, detach the webhook, drain calls, stop the service, close the proxy routes and remove authorization. A stopped listener cannot recover in-memory receipts. Do not reuse the demo phrase.
