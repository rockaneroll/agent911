import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { conversation } from "../src/conversation.ts";
import { Ledger, verifyPacket, type Scene } from "../src/ledger.ts";
import { voiceBrain } from "../src/brain.ts";

const phrase = "summer garden amber dawn";
async function open(t: TestContext, scene: Scene = "agent") {
	const ledger = new Ledger(phrase);
	ledger.intercept("example", ledger.example(scene));
	const frames: { type: string; token?: string; confirming?: boolean }[] = [];
	const call = conversation(
		() => ({ ledger, id: "example" }),
		true,
		voiceBrain(),
		(frame) => frames.push(frame as { type: string }),
		() => {},
	);
	t.after(() => call.stop());
	await call.receive({ type: "setup" });
	async function say(text: string) {
		frames.length = 0;
		await call.receive({ type: "prompt", voicePrompt: text, last: true });
		const state = frames.findLast((f) => f.type === "state");
		return {
			hold: ledger.get("example"),
			reply: frames.map((f) => f.token ?? "").join(""),
			confirming: state?.confirming,
			events: frames.map((f) => f.type),
		};
	}
	return { say, ledger, call };
}
for (const scene of ["card", "renewal", "agent"] as const) {
	test(scene +
		" listener cues and thinking time never consume a verification attempt", {
		timeout: 2500,
	}, async (t) => {
		const { say, ledger } = await open(t, scene);
		await say("Approve");
		const deadline = ledger.get("example").deadline;
		for (const words of [
			"Okay.",
			"Let me think.",
			"Uh-huh",
			"Mm-hmm",
			"Yeah",
			"Right",
			"Hmm…",
			"Okay, give me a second",
			"I'm still thinking",
			"One sec",
			"I need a moment",
			"Don't freeze it",
			"",
			"Please wait a minute",
			"Just a second please",
		]) {
			const { hold, confirming, reply } = await say(words);
			assert.equal(hold.attempts, 0, words);
			assert.equal(hold.deadline, deadline);
			assert.equal(hold.settlement, "HELD");
			assert.ok(confirming, words);
			assert.equal(reply, "", words);
		}
		const { hold } = await say(phrase);
		assert.equal(hold.status, "APPROVED_VOICE_MANDATE");
		assert.ok(hold.packet && verifyPacket(hold.packet, ledger.publicKey));
		assert.ok(!JSON.stringify(hold).includes(phrase));
	});
}
test("acknowledgment keeps the floor, pause yields, resume recalls the last safe explanation", {
	timeout: 2500,
}, async (t) => {
	const { say } = await open(t);
	const question = await say("Which agent?");
	assert.match(question.reply, /Voyager/);
	const ack = await say("Uh huh");
	assert.equal(ack.reply, "");
	assert.ok(!ack.events.includes("cancel"));
	const pause = await say("Let me think");
	assert.equal(pause.reply, "");
	assert.ok(pause.events.includes("paused"));
	for (const cue of [
		"Go on",
		"What were you saying?",
		"Please continue",
		"Resume",
	]) {
		const result = await say(cue);
		assert.match(result.reply, /Voyager/);
		assert.doesNotMatch(result.reply, /Meridian Air/);
	}
});
test("repeated cues preserve previous failures, the deadline and fail-closed rollback", {
	timeout: 2500,
}, async (t) => {
	const { say, ledger, call } = await open(t);
	await say("approve");
	await say("wrong phrase");
	for (const cue of [
		"Yeah",
		"Let me think about it",
		"Go on",
		"Hold on",
		"Okay, who's the merchant?",
	]) {
		const { hold, confirming, reply } = await say(cue);
		assert.ok(confirming);
		assert.equal(hold.attempts, 1, cue);
		assert.equal(hold.settlement, "HELD");
		assert.ok(!reply.includes("wrong phrase"));
	}
	await call.receive({ type: "prompt", last: false, voicePrompt: phrase });
	const { hold } = await say("another mistake");
	assert.equal(hold.attempts, 2);
	assert.equal(hold.status, "EXPIRED_FAIL_CLOSED");
	assert.equal(hold.settlement, "ROLLED_BACK");
	assert.ok(ledger.blocked("Meridian Air"));
});
test("only standalone cues are ignored and an explicit freeze wins", {
	timeout: 3000,
}, async (t) => {
	for (const text of [
		"Okay freeze it",
		"Uh-huh, freeze it",
		"Let me think. Freeze the payment!",
		"Go on, block this payment",
		"Okay no freeze it",
	]) {
		const { say } = await open(t);
		await say("approve");
		await say("Wait");
		const { hold } = await say(text);
		assert.equal(hold.status, "REVOKED_CIRCUIT_BREAKER", text);
		assert.equal(hold.settlement, "ROLLED_BACK");
	}
	const { say, call, ledger } = await open(t);
	await say("approve");
	await say("Let me think");
	await call.receive({ type: "dtmf", digit: "1" });
	assert.equal(ledger.get("example").status, "REVOKED_CIRCUIT_BREAKER");
});
test("negative, conditional and quoted requests leave the charge pending", {
	timeout: 2000,
}, async (t) => {
	const { say } = await open(t);
	for (const text of [
		"Okay don't freeze it",
		"What if I say freeze?",
		"Let me think about whether to freeze it",
		"Yeah, do not approve",
		"Uh huh",
	]) {
		const { hold } = await say(text);
		assert.equal(hold.status, "CALLING", text);
	}
});

test("browser confirmation survives natural replies and preserves the previous voice", {
	timeout: 18000,
}, async (t) => {
	const { chromium } = await import("playwright");
	const browser = await chromium.launch();
	t.after(() => browser.close());
	const page = await browser.newPage({ offline: true });
	page.setDefaultTimeout(3000);
	const root = "https://preview.invalid/agent911/";
	await page.route("**/*", (r) =>
		r.request().url().startsWith(root)
			? r.fulfill({
					path:
						"dist/site/" +
						(r.request().url().slice(root.length) || "index.html"),
				})
			: r.abort(),
	);
	await page.goto(root);
	await page.click("[data-scene=agent]");
	const say = async (text: string) => {
		const input = page.getByLabel("Voice prompt");
		await input.fill(text);
		await input.press("Enter");
	};
	await page.getByText("Pending hold", { exact: true }).waitFor();
	await say("Which agent?");
	await page
		.locator("#transcript")
		.filter({ hasText: /Voyager/ })
		.waitFor();
	const prev = await page.innerText("#transcript");
	await say("Uh-huh");
	assert.equal(await page.innerText("#transcript"), prev);
	await page.click("#approve");
	await page.locator("#hint").waitFor();
	await say("Okay");
	await say("Let me think");
	await page
		.locator("#transcript")
		.filter({ hasText: /Speech paused/ })
		.waitFor();
	await say("Go on");
	await page
		.locator("#transcript")
		.filter({ hasText: /Voyager/ })
		.waitFor();
	await say("blue harbor");
	await page.getByText("Approved", { exact: true }).waitFor();
});

test("a conversational prefix cannot change withdrawal, pause or question into a freeze", {
	timeout: 3500,
}, async (t) => {
	for (const [words, confirming] of [
		["Okay cancel approval", false],
		["Okay, cancel approval", false],
		["Yeah, do not approve", false],
		["Okay stop who's the merchant", true],
		["Okay don't freeze this payment", true],
		["Right, don't freeze it", true],
		["Uh huh, let me think.", true],
		["Okay, what if I say freeze?", true],
	] as const) {
		const { say } = await open(t);
		await say("approve");
		await say("wrong phrase");
		const r = await say(words);
		assert.equal(r.hold.settlement, "HELD", words);
		assert.equal(r.hold.attempts, 1, words);
		assert.equal(r.confirming, confirming, words);
	}
	for (const words of [
		"Let me think freeze this payment",
		"Mm-hmm freeze it",
		"Okay, please freeze it",
		"Uh huh. Freeze the payment!",
	]) {
		const { say } = await open(t);
		await say("approve");
		await say("wrong phrase");
		assert.equal(
			(await say(words)).hold.status,
			"REVOKED_CIRCUIT_BREAKER",
			words,
		);
	}
});
test("playback cues take priority over a matching practice phrase", {
	timeout: 2000,
}, async (t) => {
	for (const words of [
		"let me think about this",
		"what were you saying",
		"give me a second",
		"i need a moment",
		"please stop speaking now",
	]) {
		const ledger = new Ledger(words);
		ledger.intercept("example", ledger.example("renewal"));
		const call = conversation(
			() => ({ ledger, id: "example" }),
			true,
			voiceBrain(),
			() => {},
			() => {},
		);
		t.after(() => call.stop());
		await call.receive({ type: "setup" });
		for (const voicePrompt of ["approve", words])
			await call.receive({ type: "prompt", last: true, voicePrompt });
		assert.equal(ledger.get("example").settlement, "HELD", words);
		assert.equal(ledger.get("example").attempts, 0, words);
	}
});

test("typographic speech, quotes and thinking aloud never spend the last attempt", {
	timeout: 3000,
}, async (t) => {
	const { say } = await open(t);
	await say("approve");
	await say("wrong phrase");
	for (const words of [
		"Let me think about whether to freeze it",
		"Let me think. Don't freeze it.",
		"Uh‑huh",
		"Mm—hmm",
		"Okay “freeze it”",
		'Okay "freeze it"',
		"Okay 'freeze it'",
		"Okay “approve”",
		"Let me think about it, don't freeze this",
		"I am still thinking",
		"Just a moment",
	]) {
		const r = await say(words);
		assert.equal(r.hold.status, "CALLING", words);
		assert.equal(r.hold.attempts, 1, words);
		assert.equal(r.confirming, true, words);
	}
	const r = await say("I said “let me think.” Freeze this payment.");
	assert.equal(r.hold.status, "REVOKED_CIRCUIT_BREAKER");
});

test("separators and stacked prefixes preserve the final instruction", {
	timeout: 3500,
}, async (t) => {
	for (const prefix of [
		"Okay",
		"Uh-huh",
		"Let me think. Okay",
		"Hold on, yeah",
		"Give me a second. Right",
	]) {
		for (const sep of ["—", " - ", ", ", "... ", " ", ": ", "\u2011"]) {
			const { say } = await open(t);
			await say("approve");
			await say("wrong phrase");
			const pause = prefix + sep + "let me think";
			const current = await say(pause);
			assert.equal(current.hold.attempts, 1, pause);
			assert.equal(current.hold.settlement, "HELD", pause);
			const freeze = prefix + sep + "freeze it";
			assert.equal(
				(await say(freeze)).hold.status,
				"REVOKED_CIRCUIT_BREAKER",
				freeze,
			);
		}
	}
});
