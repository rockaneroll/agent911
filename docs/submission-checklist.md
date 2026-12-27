# Submission checklist

Keep this list open until each item has supporting evidence. External access, spending, publication and submission require separate owner approval.

## Verify the candidate locally

- [ ] Record the reviewed commit and its passing workflow. Use Node 26.15.1, install the locked packages and Chromium as described in the [quickstart](../README.md), then run `npm run check` and `npm run dry-run`.
- [ ] Start the [inbound rehearsal](judge-access.md). Interrupt the booking, freeze it, look up the receipt and verify the signature. Try a renewal approval in a fresh call.
- [ ] Check the [Apache-2.0 license](../LICENSE) at the repository root. Confirm the repository host detects Apache-2.0. Review the source, history and screenshots for credentials and personal information.
- [ ] Extract the local review bundle. Check the file digests, open `Agent911.html` offline and verify a pre-signed example. Review the captioned recording, the subtitle file and the [entry draft](devpost.md).

## Prepare judge access

- [ ] Choose an inbound phone number or a single outbound callback to a consenting judge. Agree on access, timing and costs privately. Keep the browser rehearsal available as the offline fallback.
- [ ] With approval, follow the [host checklist](judge-access.md) to deploy the reviewed build, confirm internal health and validate the TLS webhook, WebSocket and receipt routes.
- [ ] Enable only the agreed call mode. Test interruption, rollback and receipt access on a supervised call. Record the result privately and plan when to withdraw access.

## Publish only after approval

- [ ] Record the [demo script](demo-script.md) with the live or rehearsed call visible at the start. Label any simulation. Mask phone numbers, receipt codes, credentials and passphrases. Check the final cut is **under 3 minutes**.
- [ ] Upload the approved cut to YouTube. Test playback and audio while signed out.
- [ ] Make the repository public for judging. Check anonymous access to the reviewed source, quickstart and LICENSE.
- [ ] Review the [Devpost entry](devpost.md), including project description, repository URL, video URL and private access instructions. Submit only after final owner approval and retain the confirmation.
