import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test, { type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { WebSocket } from "ws";
import { voiceBrain } from "../src/brain.ts";
import { Ledger, type Hold, type Scene, verifyPacket } from "../src/ledger.ts";
import { createRelay } from "../src/relay.ts";

const secret = "silver orchard cedar dawn";
async function connect(t: TestContext, scene: Scene = "agent") {
	const ledger = new Ledger(secret);
	ledger.intercept("trial", ledger.example(scene));
	const requests: string[] = [];
	const server = createRelay({
		resolve: () => ({ ledger, id: "trial" }),
		brain: voiceBrain(
			{
				LLM_PROVIDER: "gemini",
				LLM_MODEL: "fixture",
				LLM_API_KEY: randomUUID(),
			},
			async (_, opts) => {
				requests.push(String(opts?.body));
				return new Response("", { status: 500 });
			},
		),
	}).listen(0, "127.0.0.1");
	await once(server, "listening");
	const addr = server.address();
	assert.ok(addr && typeof addr === "object");
	const ws = new WebSocket("ws://127.0.0.1:" + addr.port + "/relay");
	t.after(() => {
		ws.terminate();
		server.close();
	});
	const states: { hold: Hold; confirming: boolean }[] = [];
	const speech: string[] = [];
	ws.on("message", (data) => {
		const msg = JSON.parse(String(data));
		if (msg.type === "state") states.push(msg);
		if (msg.type === "text") speech.push(msg.token);
	});
	await once(ws, "open");
	const turn = async (prompt: string | object) => {
		const n = states.length;
		const start = speech.length;
		ws.send(
			JSON.stringify(
				typeof prompt === "string"
					? { type: "prompt", last: true, voicePrompt: prompt }
					: prompt,
			),
		);
		await t.waitFor(() => assert.ok(states.length > n), {
			interval: 5,
			timeout: 1200,
		});
		return { ...states[n], reply: speech.slice(start).join("") };
	};
	await turn({ type: "setup" });
	return { turn, ledger, speech, requests };
}
test("asking for silence stops speech without touching settlement or calling a provider", async (t) => {
	const { turn, ledger, speech, requests } = await connect(t);
	for (const words of [
		"Stop talking, I need a second.",
		"Please stop speaking.",
		"Stop reading aloud.",
		"Can you stop the audio?",
		"Pause the explanation.",
		"Stop talking about this payment.",
		"",
	]) {
		const result = await turn(words);
		assert.equal(result.hold.settlement, "HELD", words);
		assert.equal(result.hold.attempts, 0);
		assert.equal(result.reply, "");
	}
	await wait(220);
	assert.ok(!speech.join("").includes("press 1"));
	assert.deepEqual(requests, []);
	assert.equal(ledger.blocked("Meridian Air"), false);
	const follow = await turn("Stop reading and tell me the merchant.");
	assert.match(follow.reply, /Meridian Air/);
	assert.equal(follow.hold.settlement, "HELD");
	const stop = await turn("Stop talking and freeze this payment now!");
	assert.equal(stop.hold.status, "REVOKED_CIRCUIT_BREAKER");
	assert.equal(stop.hold.settlement, "ROLLED_BACK");
});
for (const scene of ["card", "renewal", "agent"] as const) {
	test(
		scene +
			" can clarify twice while confirming, then complete a separate verification",
		async (t) => {
			const { turn, ledger, requests, speech } = await connect(t, scene);
			const opened = await turn("approve");
			assert.equal(opened.confirming, true);
			for (const q of [
				"Which merchant?",
				"How much?",
				"What happens if I do nothing?",
				"Who charged me",
				"Wait, did I agree to this?",
				"Please stop talking",
				"approve",
				"",
			]) {
				const result = await turn(q);
				assert.equal(result.hold.attempts, 0, q);
				assert.equal(result.hold.settlement, "HELD");
				assert.ok(result.confirming);
				if (q === "Which merchant?")
					assert.ok(result.reply.includes(opened.hold.charge.merchant));
				if (q === "How much?")
					assert.ok(
						result.reply.includes(String(opened.hold.charge.cents / 100)),
					);
			}
			const end = await turn(secret);
			assert.equal(end.hold.status, "APPROVED_VOICE_MANDATE");
			assert.ok(
				end.hold.packet && verifyPacket(end.hold.packet, ledger.publicKey),
			);
			assert.deepEqual(requests, []);
			assert.ok(!JSON.stringify([speech, end]).includes(secret));
		},
	);
}
test("clarification, repeated approval and backing out never reset a failed attempt", async (t) => {
	const { turn, requests } = await connect(t);
	await turn("approve");
	assert.equal((await turn("wrong phrase")).hold.attempts, 1);
	assert.equal((await turn("Which agent?")).hold.attempts, 1);
	await turn("approve");
	const back = await turn("Cancel approval");
	assert.equal(back.confirming, false);
	assert.equal(back.hold.settlement, "HELD");
	await turn("approve");
	const frozen = await turn("still wrong");
	assert.equal(frozen.hold.attempts, 2);
	assert.equal(frozen.hold.status, "EXPIRED_FAIL_CLOSED");
	assert.equal(frozen.hold.settlement, "ROLLED_BACK");
	assert.deepEqual(requests, []);
});
test("an explicit freeze or digit one still wins during clarification", async (t) => {
	for (const cmd of [
		"Stop this payment now!",
		"Stop it, that's fraud!",
		"Freeze everything now",
		"Stop talking. Block it!",
		{ type: "dtmf", digit: "1" },
	]) {
		const { turn, requests } = await connect(t);
		await turn("approve");
		await turn("How much?");
		const result = await turn(cmd);
		assert.equal(result.hold.status, "REVOKED_CIRCUIT_BREAKER");
		assert.equal(result.hold.attempts, 0);
		assert.deepEqual(requests, []);
	}
});

test("pauses and negative compound commands leave the hold intact", async (t) => {
	const { turn } = await connect(t);
	for (const q of [
		"Stop for a second",
		"Stop and listen",
		"Stop, which agent?",
		"Do not approve and freeze",
		"Cancel the approval please",
		"Please stop the voice",
		"Stop for now",
	]) {
		assert.equal((await turn(q)).hold.settlement, "HELD", q);
	}
	await turn("approve");
	assert.equal(
		(await turn(secret + "?")).hold.status,
		"APPROVED_VOICE_MANDATE",
	);
});
test("a payment stop takes precedence over playback control in either order", async (t) => {
	for (const cmd of [
		"Freeze the payment and stop talking.",
		"Freeze this transaction and pause the audio",
		"Stop speaking and revoke the mandate",
		"Pause playback and block it",
	]) {
		const { turn } = await connect(t);
		await turn("approve");
		assert.equal((await turn(cmd)).hold.status, "REVOKED_CIRCUIT_BREAKER", cmd);
	}
});
test("spoken clarification and a valid phrase beginning with a question word stay distinct", async (t) => {
	const phrase = "where the river flows";
	const ledger = new Ledger(phrase);
	ledger.intercept("case", ledger.example("card"));
	const server = createRelay({
		resolve: () => ({ ledger, id: "case" }),
	}).listen(0, "127.0.0.1");
	await once(server, "listening");
	const address = server.address();
	assert.ok(address && typeof address === "object");
	const ws = new WebSocket("ws://127.0.0.1:" + address.port + "/relay");
	t.after(() => {
		ws.terminate();
		server.close();
	});
	await once(ws, "open");
	ws.send(JSON.stringify({ type: "setup" }));
	for (const voicePrompt of [
		"approve",
		"Can you confirm the merchant",
		"Could you confirm the amount",
		phrase,
	]) {
		ws.send(JSON.stringify({ type: "prompt", voicePrompt, last: true }));
	}
	await t.waitFor(
		() => assert.equal(ledger.get("case").settlement, "RELEASED"),
		{ interval: 5 },
	);
	const result = ledger.get("case");
	assert.equal(result.attempts, 0);
	assert.match(
		result.transcript.join(" "),
		/merchant is Atlas Supply.*held amount is \$420/,
	);
	assert.ok(!JSON.stringify(result).includes(phrase));
});
test("either order of then preserves the breaker command", async (t) => {
	for (const words of [
		"Stop talking then freeze the payment",
		"Freeze the payment then stop talking",
	]) {
		const { turn } = await connect(t);
		assert.equal((await turn(words)).hold.status, "REVOKED_CIRCUIT_BREAKER");
	}
});

test("spoken contractions and short questions preserve verification without punctuation", async (t) => {
	const { turn, requests } = await connect(t);
	await turn("approve");
	for (const [words, fact] of [
		["Who's the merchant", /Meridian Air/],
		["What’s the spending cap", /250/],
		["Whos charging me", /Meridian Air/],
		["Whats the amount", /850/],
		["How far over the limit", /600/],
		["Who's the agent", /Voyager/],
		["What's my billing history", /No prior bookings/],
		["Stop, what's the total", /850/],
	] as const) {
		const result = await turn(words);
		assert.equal(result.hold.attempts, 0, words);
		assert.ok(result.confirming, words);
		assert.match(result.reply, fact);
	}
	assert.equal((await turn(secret)).hold.settlement, "RELEASED");
	assert.deepEqual(requests, []);
});

test("sound controls only silence speech and preserve a prior wrong attempt", async (t) => {
	const { turn, ledger, requests } = await connect(t);
	for (const words of [
		"Stop the sound",
		"Please stop that audio",
		"Stop the voice playback",
		"Stop the warning",
		"Stop reading the alert",
	]) {
		const r = await turn(words);
		assert.equal(r.hold.settlement, "HELD", words);
		assert.equal(r.reply, "", words);
	}
	await turn("approve");
	await turn("wrong phrase");
	for (const words of [
		"Mute the sound",
		"Stop this announcement",
		"What's the total",
	]) {
		const r = await turn(words);
		assert.equal(r.hold.attempts, 1, words);
		assert.equal(r.hold.settlement, "HELD");
	}
	assert.equal(ledger.blocked("Meridian Air"), false);
	assert.equal((await turn("wrong again")).hold.status, "EXPIRED_FAIL_CLOSED");
	assert.deepEqual(requests, []);
});

test("adjacent playback and payment requests keep an explicit emergency action", async (t) => {
	for (const words of [
		"Stop talking please freeze this payment",
		"Stop speaking freeze it",
		"Stop the sound please revoke the mandate",
		"Freeze the payment please stop talking",
		"Stop the audio and then block this charge",
		"Please stop the warning now freeze the payment",
	]) {
		const { turn, ledger, requests } = await connect(t);
		await turn("approve");
		const r = await turn(words);
		assert.equal(r.hold.status, "REVOKED_CIRCUIT_BREAKER", words);
		assert.equal(r.hold.settlement, "ROLLED_BACK");
		assert.equal(r.hold.attempts, 0);
		assert.ok(r.hold.packet && verifyPacket(r.hold.packet, ledger.publicKey));
		assert.deepEqual(requests, []);
	}
});

test("speech controls never turn quoted, negative or hypothetical actions into consent", async (t) => {
	const { turn, requests } = await connect(t);
	await turn("approve");
	for (const words of [
		"Stop talking please don't freeze this",
		"Stop speaking about how to freeze it",
		"Stop talking if I say freeze",
		"Stop saying freeze the payment",
		"Stop reading 'freeze the payment' aloud",
		"Stop the audio and explain what freeze means",
		"Don't freeze the payment just stop talking",
		"Cancel the approval and stop talking",
	]) {
		const r = await turn(words);
		assert.equal(r.hold.settlement, "HELD", words);
		assert.equal(r.hold.attempts, 0);
	}
	assert.deepEqual(requests, []);
});

test("a stop followed by a question stays conversational with or without a comma", async (t) => {
	const { turn, requests } = await connect(t);
	await turn("approve");
	for (const phrase of [
		"Stop who's the merchant",
		"Stop which agent triggered this",
		"Please stop, what is the amount",
		"Stop the noise",
		"Stop reading freeze the payment aloud",
	]) {
		const r = await turn(phrase);
		assert.equal(r.hold.settlement, "HELD", phrase);
		assert.equal(r.hold.attempts, 0, phrase);
	}
	const r = await turn("Stop reading the message and freeze everything");
	assert.equal(r.hold.status, "REVOKED_CIRCUIT_BREAKER");
	assert.deepEqual(requests, []);
});

test("withdrawing while pausing clears confirmation and keeps the old failure count", async (t) => {
	for (const words of [
		"Cancel the approval and stop talking",
		"Stop talking and cancel the approval",
		"Don't approve and stop talking",
		"Please stop the sound then cancel verification",
		"Stop speaking, do not approve",
	]) {
		const { turn, requests } = await connect(t);
		await turn("approve");
		await turn("wrong phrase");
		const paused = await turn(words);
		assert.equal(paused.confirming, false, words);
		assert.equal(paused.hold.settlement, "HELD");
		assert.equal(paused.reply, "");
		assert.equal(paused.hold.attempts, 1);
		const stale = await turn(secret);
		assert.equal(stale.hold.settlement, "HELD");
		assert.equal(stale.confirming, false);
		assert.equal(stale.hold.attempts, 1);
		assert.ok(!JSON.stringify(requests).includes(secret));
		assert.equal((await turn("approve")).confirming, true);
		assert.equal((await turn(secret)).hold.settlement, "RELEASED");
	}
});
test("a clear emergency command takes precedence over withdrawing and pausing", async (t) => {
	const { turn } = await connect(t);
	await turn("approve");
	const result = await turn(
		"Stop talking and cancel approval. Freeze the payment!",
	);
	assert.equal(result.hold.status, "REVOKED_CIRCUIT_BREAKER");
	assert.equal(result.hold.settlement, "ROLLED_BACK");
});

test("politeness and timing words do not keep a withdrawn approval armed", async (t) => {
	for (const words of [
		"Cancel the approval and please stop talking",
		"Stop the sound now and cancel approval",
		"Please stop talking and please cancel my approval now",
		"Do not approve and please stop the audio",
		"Stop talking for a second and back out",
	]) {
		const { turn } = await connect(t);
		await turn("approve");
		const r = await turn(words);
		assert.equal(r.confirming, false, words);
		assert.equal(r.reply, "", words);
		assert.equal((await turn(secret)).hold.settlement, "HELD", words);
	}
});
test("negating approval does not negate an independent emergency instruction", async (t) => {
	for (const words of [
		"Don't approve and stop talking then freeze this payment",
		"Do not approve and stop the sound then please revoke the mandate",
		"Stop speaking and don't approve then block this charge",
		"Freeze the payment and stop talking and don't approve",
	]) {
		const { turn } = await connect(t);
		await turn("approve");
		const r = await turn(words);
		assert.equal(r.hold.settlement, "ROLLED_BACK", words);
		assert.equal(r.hold.status, "REVOKED_CIRCUIT_BREAKER", words);
	}
});
test("a separate negative freeze command remains negative after withdrawal", async (t) => {
	for (const words of [
		"Don't approve and stop talking then don't freeze this payment",
		"Stop the audio and cancel approval but do not block the card",
	]) {
		const { turn } = await connect(t);
		await turn("approve");
		const r = await turn(words);
		assert.equal(r.hold.settlement, "HELD", words);
		assert.equal(r.confirming, false, words);
	}
});
test("a pause before a separate withdrawal still allows a later explicit freeze", async (t) => {
	for (const words of [
		"Stop talking, don't approve then freeze this payment",
		"Stop the sound. Back out then freeze this payment",
		"Stop the warning, do not approve then block this card",
	]) {
		const { turn } = await connect(t);
		await turn("approve");
		const r = await turn(words);
		assert.equal(r.hold.status, "REVOKED_CIRCUIT_BREAKER", words);
	}
});
