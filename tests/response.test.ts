import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { voiceBrain } from "../src/brain.ts";
import { Ledger } from "../src/ledger.ts";

const env = {
	LLM_PROVIDER: "gemini",
	LLM_MODEL: "fixture",
	LLM_API_KEY: randomUUID(),
};
const example = new Ledger("silver orchard hazel grove").example("agent");
const event = (text: string, finishReason?: string) =>
	"data: " +
	JSON.stringify({
		candidates: [{ content: { parts: [{ text }] }, finishReason }],
	}) +
	"\n\n";
const proposal = JSON.stringify({
	intent: "answer_context",
	reply: "The fare changed at checkout.",
});
async function ask(brain: ReturnType<typeof voiceBrain>, question: string) {
	const tokens: string[] = [];
	const result = await brain
		.plan(question, example)
		.speak(new AbortController().signal, (text) => tokens.push(text));
	return { result, text: tokens.join("").trim() };
}

test("direct factual questions have no network wait even with a slow provider", async () => {
	let calls = 0;
	const b = voiceBrain(env, async () => {
		calls++;
		return new Response("", { status: 503 });
	});
	for (const [q, answer] of [
		["How much?", /850/],
		["Who charged me?", /Meridian/],
		["How far over the limit?", /600/],
		["What's the spending cap?", /250/],
		["What happens if I do nothing?", /rolls back/],
		["How much did they try to take?", /850/],
		["Who's getting my money?", /Meridian/],
		["Have I used them before?", /No prior/],
	] as const) {
		assert.match((await ask(b, q)).text, answer);
	}
	assert.equal(calls, 0);
	await ask(b, "How much? And can this be a bait and switch?");
	assert.equal(calls, 1);
});
test("a valid provider finish marker ends speech once, even if the connection never closes", async () => {
	let cancelled = false;
	const b = voiceBrain(
		env,
		async () =>
			new Response(
				new ReadableStream({
					start(controller) {
						controller.enqueue(
							new TextEncoder().encode(event(proposal, "STOP")),
						);
					},
					cancel() {
						cancelled = true;
					},
				}),
			),
		1000,
	);
	const reply = await Promise.race([
		ask(b, "What happened at checkout?"),
		new Promise<never>((_, reject) =>
			setTimeout(() => reject(Error("Waited for transport EOF")), 600).unref(),
		),
	]);
	assert.equal(reply.text, "The fare changed at checkout.");
	assert.equal(reply.result, "answer_context");
	assert.ok(cancelled);
});
test("interrupted output stays silent, a truncated answer falls back, the next turn recovers", async () => {
	let sends = 0;
	const b = voiceBrain(env, async () => {
		sends++;
		if (sends === 1)
			return new Response(
				new ReadableStream({
					start(controller) {
						controller.enqueue(
							new TextEncoder().encode(event(proposal.slice(0, 25))),
						);
					},
				}),
			);
		if (sends === 2) return new Response(event(proposal, "MAX_TOKENS"));
		return new Response(event(proposal, "STOP"));
	});
	const c = new AbortController();
	const partial: string[] = [];
	const planned = b
		.plan("What happened at checkout?", example)
		.speak(c.signal, (t) => partial.push(t));
	c.abort();
	await planned;
	assert.deepEqual(partial, []);
	const fallback = await ask(b, "What happened at checkout?");
	assert.match(fallback.text, /Meridian Air/);
	assert.doesNotMatch(fallback.text, /The fare changed at checkout/);
	assert.equal(
		(await ask(b, "What happened at checkout?")).text,
		"The fare changed at checkout.",
	);
	assert.equal(sends, 3);
});
test("unrecognized purchases prompt a choice without automatically blocking a merchant", async () => {
	const answer = await ask(voiceBrain(), "I don't recognize this purchase");
	assert.match(answer.text, /Meridian Air/);
	assert.match(answer.text, /freeze.*press 1/i);
	assert.notEqual(answer.result, "freeze_now");
});
test("a local answer can ground a later open question without disclosing the verification phrase", async () => {
	let sent = "";
	const b = voiceBrain(env, async (_, init) => {
		sent = String(init?.body);
		return new Response(event(proposal, "STOP"));
	});
	const memory = {
		history: [] as string[],
		sensitive: (text: string) => text.includes("orchard"),
	};
	for (const q of ["Who charged me?", "What about the fare?"]) {
		await b
			.plan(q, example, undefined, memory)
			.speak(new AbortController().signal, () => {});
	}
	assert.ok(sent.includes("Who charged me?"));
	assert.ok(sent.includes("What about the fare?"));
	assert.ok(!sent.includes("orchard"));
});
test("a proposed action inside an unfinished provider stream is never applied", async () => {
	const proposed = JSON.stringify({
		intent: "freeze_now",
		reply: "You want this stopped.",
	});
	const b = voiceBrain(
		env,
		async () => new Response(event(proposed, "MAX_TOKENS")),
	);
	const answer = await ask(b, "Pull the plug on this purchase.");
	assert.notEqual(answer.result, "freeze_now");
	assert.doesNotMatch(answer.text, /You want this stopped/);
});
test("common paraphrases stay local and unfamiliar charges preserve follow-up choices", async () => {
	let calls = 0;
	const brain = voiceBrain(env, async () => {
		calls++;
		throw Error("Unexpected provider call");
	});
	for (const [q, re] of [
		["What is the amount?", /850/],
		["Who's the merchant?", /Meridian/],
		["Who is charging me?", /Meridian/],
		["Who gets paid?", /Meridian/],
		[
			"I don't recognize this purchase, what happens if I do nothing?",
			/rolls back/,
		],
		["I don't recognize it. Which agent did this?", /Voyager/],
	] as const)
		assert.match((await ask(brain, q)).text, re);
	assert.equal(calls, 0);
	for (const word of ["so", "and", "please"]) {
		assert.equal(
			brain.plan("I don't recognize it " + word + " freeze this", example)
				.intent,
			"freeze_now",
		);
	}
	assert.equal(
		brain.plan("I don't recognize it so don't freeze this", example).intent,
		"answer_context",
	);
});
