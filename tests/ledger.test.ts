import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Ledger, verifyPacket, type Scene } from "../src/ledger.ts";

const phrase = randomUUID();
const scenarios: Scene[] = ["card", "renewal", "agent"];
function setup(scene: Scene = "card") {
	let now = 1000;
	const ledger = new Ledger(phrase, () => now);
	const charge = ledger.example(scene);
	const hold = ledger.intercept("one", charge);
	return {
		ledger,
		charge,
		hold,
		advance: () => {
			now = hold.deadline;
		},
	};
}
test("empty queue, unflagged transactions, invalid amounts and tampered limits leave no state", () => {
	assert.throws(() => new Ledger(""));
	const l = new Ledger(phrase);
	assert.equal(l.pending().length, 0);
	assert.throws(() => l.get("missing"));
	assert.throws(() => l.intercept("", l.example("card")));
	const a = l.example("agent");
	assert.ok(a.mandate);
	assert.throws(
		() =>
			l.intercept("bad", {
				...a,
				mandate: { ...a.mandate, limit: 1 } as typeof a.mandate,
			}),
		/Invalid mandate/,
	);
	assert.throws(
		() =>
			l.intercept("bad", {
				...a,
				mandate: { ...a.mandate, limit: 100000 } as typeof a.mandate,
			}),
		/Invalid mandate/,
	);
	assert.throws(() => l.intercept("bad", { ...a, mandate: undefined }));
	for (const cents of [
		0,
		-10,
		NaN,
		10.2,
		Infinity,
		Number.MAX_SAFE_INTEGER + 1,
	])
		assert.throws(() => l.intercept("bad", { ...a, cents }));
	assert.throws(() => l.intercept("safe", { ...a, cents: 100 }));
	assert.equal(l.pending().length, 0);
});
for (const [i, scene] of scenarios.entries()) {
	test(`${scene} holds, cancels settlement, signs evidence and rejects replays`, async () => {
		const { ledger: l, charge, hold } = setup(scene);
		assert.equal(hold.charge.cents, [42000, 19900, 85000][i]);
		assert.equal(hold.status, "PENDING_HOLD");
		assert.deepEqual(l.intercept("one", charge), hold);
		assert.throws(() => l.intercept("one", { ...charge, cents: 99999 }));
		assert.equal(l.pending().length, 1);
		assert.equal(l.call("one").status, "CALLING");
		const receipt = l.freeze("one");
		assert.equal(receipt.status, "REVOKED_CIRCUIT_BREAKER");
		assert.equal(receipt.settlement, "ROLLED_BACK");
		assert.equal(l.pending().length, 0);
		assert.ok(l.blocked(charge.merchant));
		assert.throws(() => l.intercept("again", charge));
		const packet = receipt.packet;
		assert.ok(packet);
		assert.ok(verifyPacket(JSON.parse(JSON.stringify(packet)), l.publicKey));
		assert.match(
			packet.data.summary,
			[/card.*blocked/i, /renewal.*cancel/i, /AP2.*x402.*revoked/i][i],
		);
		if (scene === "card")
			assert.throws(() =>
				l.intercept("new", { ...charge, merchant: "Another store" }),
			);
		if (scene === "agent") {
			assert.ok(charge.mandate);
			assert.ok(l.revoked(charge.mandate.id));
			assert.throws(() =>
				l.intercept("different", { ...charge, merchant: "Another store" }),
			);
		}
		assert.deepEqual(l.freeze("one"), receipt);
		assert.deepEqual(await l.approve("one", phrase, "late"), receipt);
		assert.deepEqual(l.expire("one"), receipt);
		packet.data.summary = "tampered";
		assert.ok(!verifyPacket(packet, l.publicKey));
		const original = l.get("one").packet;
		assert.ok(original);
		assert.notEqual(original.data.summary, packet.data.summary);
		assert.ok(!verifyPacket(original, new Ledger(phrase).publicKey));
	});
	test(`${scene} approval needs a call and binds redacted transcript, time and action`, async () => {
		const { ledger: l } = setup(scene);
		await assert.rejects(l.approve("one", phrase, "early"));
		l.call("one");
		l.record("one", "Asked about merchant");
		const result = await l.approve("one", phrase, "first");
		assert.equal(result.status, "APPROVED_VOICE_MANDATE");
		assert.equal(result.settlement, "RELEASED");
		const packet = result.packet;
		assert.ok(packet);
		assert.match(packet.data.summary, /Voice-Signed Mandate/);
		const digest = await crypto.subtle.digest(
			"SHA-256",
			new TextEncoder().encode(
				JSON.stringify([result.transcript, 1000, result.status]),
			),
		);
		assert.equal(packet.data.digest, Buffer.from(digest).toString("hex"));
		assert.ok(verifyPacket(packet, l.publicKey));
		assert.ok(!JSON.stringify(result).includes(phrase));
		assert.deepEqual(l.freeze("one"), result);
		assert.equal(l.blocked(result.charge.merchant), false);
	});
}
test("two distinct failed attempts freeze, repeated deliveries count once", async () => {
	const { ledger: l } = setup();
	l.call("one");
	await l.approve("one", "wrong", "try");
	assert.equal((await l.approve("one", "wrong", "try")).attempts, 1);
	assert.equal((await l.approve("one", phrase, "try")).status, "CALLING");
	const locked = await l.approve("one", "", "second");
	assert.equal(locked.status, "EXPIRED_FAIL_CLOSED");
	assert.ok(l.blocked(locked.charge.merchant));
	assert.equal(locked.attempts, 2);
});
test("deadline is inclusive even before the timer fires, and disconnect freezes", async () => {
	const { ledger: l, advance } = setup("agent");
	l.call("one");
	advance();
	assert.equal(
		(await l.approve("one", phrase, "first")).status,
		"EXPIRED_FAIL_CLOSED",
	);
	assert.equal(l.pending().length, 0);
	assert.equal(setup().ledger.expire("one").settlement, "ROLLED_BACK");
});
test("concurrent freeze beats an in-flight approval and blocks other held payments", async () => {
	const { ledger: l, charge } = setup("agent");
	l.intercept("two", charge);
	l.call("one");
	l.call("two");
	const pending = l.approve("one", phrase, "event");
	l.freeze("two");
	assert.notEqual((await pending).settlement, "RELEASED");
	assert.equal(
		(await l.approve("one", phrase, "later")).settlement,
		"ROLLED_BACK",
	);
});
test("signing failure rolls back all side effects", () => {
	const l = new Ledger(phrase, Date.now, () => {
		throw Error("signing unavailable");
	});
	const before = l.intercept("one", l.example("card"));
	assert.throws(() => l.freeze("one"), /signing unavailable/);
	assert.deepEqual(l.get("one"), before);
	assert.ok(!l.blocked(before.charge.merchant));
});
test("terminal states are absorbing for every four-event sequence", async () => {
	for (let n = 0; n < 256; n++) {
		const { ledger: l } = setup();
		l.call("one");
		let previous = l.get("one");
		for (let i = 0; i < 4; i++) {
			const next = await [
				() => l.expire("one"),
				() => l.freeze("one"),
				() => l.approve("one", phrase, String(i)),
				() => l.approve("one", "wrong", String(i)),
			][(n >> (i * 2)) & 3]();
			if (previous.status !== "CALLING") assert.deepEqual(next, previous);
			previous = next;
		}
		assert.notEqual(previous.settlement, "HELD");
	}
});
