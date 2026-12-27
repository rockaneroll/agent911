import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { Ledger, dollars, type Scene } from "../src/ledger.ts";
import { voiceBrain } from "../src/brain.ts";
import { verify } from "../src/signature.ts";
import { walkthrough } from "../src/walkthrough.ts";

// Sign the six sample outcomes once. No signing material ships with the file.
async function example(scene: Scene) {
	const phrase = randomUUID();
	const ledger = new Ledger(phrase);
	const charge = ledger.example(scene);
	const question =
		scene === "card"
			? "Which card?"
			: scene === "agent"
				? "Which agent?"
				: "Billing history?";
	const answer = voiceBrain().plan(question, charge).fallback;
	const warning = voiceBrain().plan("Why flagged?", charge).fallback;
	async function sample(approve: boolean) {
		const id = randomUUID();
		ledger.intercept(id, charge);
		ledger.call(id);
		ledger.record(id, "Relay: " + warning);
		ledger.record(id, "Caller: context request");
		ledger.record(id, "Relay: " + answer);
		ledger.record(
			id,
			approve ? "Caller: passphrase withheld" : "Caller: freeze",
		);
		const hold = approve
			? await ledger.approve(id, phrase, randomUUID())
			: ledger.freeze(id);
		if (!hold.packet) throw Error("Missing signed example");
		return { id, status: hold.status, packet: hold.packet };
	}
	const approved = await sample(true);
	const revoked = await sample(false);
	return {
		merchant: charge.merchant,
		amount: dollars(charge.cents),
		question,
		answer,
		warning,
		approved,
		revoked,
		publicKey: ledger.publicKey,
	};
}
const examples = await Promise.all(
	(["card", "renewal", "agent"] as const).map(example),
);
const data = JSON.stringify(examples).replaceAll("<", "\\u003c");
const html = readFileSync("public/walkthrough.html", "utf8").replace(
	"/* INIT */",
	() => `(${walkthrough})(${data},${verify})`,
);
writeFileSync("dist/Agent911.html", html);
