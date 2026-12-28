import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Ledger, verifyPacket, type Scene } from "../src/ledger.ts";
import { conversation } from "../src/conversation.ts";
import { voiceBrain } from "../src/brain.ts";
import { localAnswer } from "../src/dialogue.ts";

async function rehearsal(t: TestContext, scene: Scene) {
	const ledger = new Ledger("silver orchard cedar dawn");
	ledger.intercept("hold", ledger.example(scene));
	const words: string[] = [];
	const call = conversation(
		() => ({ ledger, id: "hold" }),
		false,
		voiceBrain(),
		(f) => {
			if ("token" in f) words.push(String(f.token));
		},
		() => {},
	);
	t.after(() => call.stop());
	await call.receive({ type: "setup" });
	return {
		words,
		ledger,
		call,
		async say(voicePrompt: string) {
			words.length = 0;
			await call.receive({ type: "prompt", voicePrompt, last: true });
			return words.join("");
		},
	};
}
for (const scene of ["card", "renewal", "agent"] as const)
	test(scene +
		" opens with the assistant, the hold and one plain-language risk", {
		timeout: 3500,
	}, async (t) => {
		const { words, ledger, say } = await rehearsal(t, scene);
		const charge = ledger.get("hold").charge;
		assert.match(words[0], /Agent911.*automated security assistant/i);
		assert.match(words[0], /on hold/i);
		assert.ok(words[0].includes(charge.merchant));
		assert.ok(words[0].includes("$" + charge.cents / 100));
		await t.waitFor(() => assert.match(words.join(""), /freeze.*press 1/i), {
			interval: 10,
		});
		const full = words.join("");
		assert.doesNotMatch(full, /\.00\b|x402|AP2/);
		assert.match(
			full,
			{ card: /first|new/i, renewal: /trial/i, agent: /Voyager.*\$250/ }[scene],
		);
		assert.ok(full.split(/\s+/).length <= 46);
		const result = await say("Freeze it");
		assert.match(result, /blocked|frozen/i);
		assert.doesNotMatch(result, /x402|AP2|·/);
		assert.match(
			result,
			{ card: /card/i, renewal: /renewal/i, agent: /Voyager/ }[scene],
		);
		const hold = ledger.get("hold");
		assert.ok(hold.packet && verifyPacket(hold.packet, ledger.publicKey));
		assert.equal(hold.settlement, "ROLLED_BACK");
		if (scene === "agent")
			assert.match(hold.packet.data.summary, /AP2.*x402.*revoked/);
	});
test("short factual replies preserve focus and separate identifiers from everyday conversation", {
	timeout: 2800,
}, async (t) => {
	const { say, ledger } = await rehearsal(t, "agent");
	for (const question of [
		"Which agent?",
		"Wait, which agent did this?",
		"Who's the agent",
	]) {
		const reply = await say(question);
		assert.match(reply, /Voyager.*250/);
		assert.doesNotMatch(reply, /x402|7092|AP2/);
	}
	for (const question of [
		"So how much over is that?",
		"How far over the limit?",
		"How far over?",
	]) {
		const reply = await say(question);
		assert.match(reply, /^.{0,16}\$600 over/);
		assert.ok(reply.length < 52);
	}
	assert.match(await say("What is the mandate?"), /AP2-7092/);
	await say("approve");
	assert.doesNotMatch(await say("Which agent?"), /passphrase|ask more/i);
	assert.equal(await say("Let me think"), "");
	const approved = await say("silver orchard cedar dawn");
	assert.match(approved, /approved/i);
	assert.doesNotMatch(approved, /silver orchard|·/);
	assert.equal(ledger.get("hold").settlement, "RELEASED");
});
test("spoken replies use current amounts, support cents, and never fabricate a booking", {
	timeout: 2200,
}, () => {
	const ledger = new Ledger("silver orchard cedar dawn");
	const c = ledger.example("agent");
	assert.ok(c.mandate);
	const updated = {
		...c,
		cents: 57475,
		mandate: { ...c.mandate, limit: 33050, agent: "Courier" },
	};
	assert.match(
		localAnswer("How far over?", updated).fallback,
		/\$244\.25 over/,
	);
	assert.match(
		localAnswer("Which agent?", updated).fallback,
		/Courier.*330\.50/,
	);
	assert.doesNotMatch(
		localAnswer("How far over?", ledger.example("card")).fallback,
		/Voyager|\$600|flight/,
	);
});
test("an interruption prevents the rest of the alert and a failed confirmation never sounds approved", {
	timeout: 2500,
}, async (t) => {
	const { say, call, words, ledger } = await rehearsal(t, "renewal");
	await call.receive({ type: "interrupt" });
	await say("approve");
	await say("wrong");
	assert.equal(await say("Give me a second"), "");
	const answer = await say("wrong again");
	assert.match(answer, /couldn.t verify|verification failed/i);
	assert.doesNotMatch(answer, /approved/i);
	await new Promise((resolve) => setTimeout(resolve, 520));
	assert.doesNotMatch(words.join(""), /press 1/);
	assert.equal(ledger.get("hold").settlement, "ROLLED_BACK");
});
test("mixed questions keep technical identifiers out unless requested", {
	timeout: 2000,
}, () => {
	const c = new Ledger("silver orchard cedar dawn").example("agent");
	for (const [words, number] of [
		["How much is the limit?", 250],
		["How far over the limit, please?", 600],
		["Please tell me how much over the limit that is", 600],
		["Wait, which agent triggered this? What was the amount?", 850],
		["How much is my spending cap?", 250],
		["How much did Voyager spend over the limit?", 600],
	] as const) {
		const reply = localAnswer(words, c).fallback;
		assert.doesNotMatch(reply, /AP2|x402|7092/i, words);
		assert.ok(reply.includes("$" + number), reply);
		if (number !== 850) assert.doesNotMatch(reply, /850/);
	}
	assert.match(localAnswer("Which mandate was that?", c).fallback, /AP2-7092/);
	assert.match(
		localAnswer("How much is the payment and what's the limit?", c).fallback,
		/850.*250/,
	);
});
