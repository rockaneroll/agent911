import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import test, { type TestContext } from "node:test";
import { WebSocket } from "ws";
import { verifyPacket } from "../src/ledger.ts";
import { inbound, prepare } from "../src/live.ts";

const hex = () => randomBytes(16).toString("hex");
const phone = "+12025550111";
const env = {
	LIVE_MODE: "inbound_demo",
	ALLOW_LIVE_INBOUND: "yes",
	TWILIO_ACCOUNT_SID: "AC" + hex(),
	TWILIO_AUTH_TOKEN: hex(),
	TWILIO_PHONE_NUMBER: "+12025550112",
	VOICE_PASSPHRASE: "cedar mellow jade orchard",
	PUBLIC_WSS_URL: "wss://relay.example/relay",
};
const sign = (text: string) =>
	createHmac("sha1", env.TWILIO_AUTH_TOKEN).update(text).digest("base64");
const sid = () => "CA" + hex();
test("inbound requires its own mode, permission and credentials, never enables dialing", () => {
	for (const k of Object.keys(env))
		assert.throws(() => inbound({ ...env, [k]: "" }), k);
	for (const mode of ["other", "outbound_single"])
		assert.throws(() => inbound({ ...env, LIVE_MODE: mode }));
	assert.throws(() =>
		prepare(
			{ ...env, OWNER_PHONE_NUMBER: phone, ALLOW_PAID_CALL: "yes" },
			"agent",
		),
	);
});
async function fixture(t: TestContext) {
	const { server } = inbound(env);
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const addr = server.address();
	assert.ok(addr && typeof addr === "object");
	const base = "http://127.0.0.1:" + addr.port;
	const sockets: WebSocket[] = [];
	t.after(() => {
		for (const ws of sockets) ws.terminate();
		server.close();
	});
	const post = (
		id: string,
		signature?: string,
		changes: Record<string, string> = {},
	) => {
		const body = new URLSearchParams({
			CallSid: id,
			AccountSid: env.TWILIO_ACCOUNT_SID,
			To: env.TWILIO_PHONE_NUMBER,
			From: phone,
			Direction: "inbound",
			...changes,
		});
		body.sort();
		const value =
			signature ??
			sign(
				"https://relay.example/voice" +
					Array.from(body, ([k, v]) => k + v).join(""),
			);
		return fetch(base + "/voice", {
			method: "POST",
			body,
			headers: value ? { "X-Twilio-Signature": value } : {},
		});
	};
	const read = (key: string, route = "status", method = "GET") =>
		fetch(base + "/demo/" + route, {
			method,
			headers: { authorization: "Bearer " + key },
		});
	async function reservation() {
		const id = sid();
		const res = await post(id);
		assert.equal(res.status, 200);
		const xml = await res.text();
		const grant = xml.match(/name="grant" value="([^"]+)"/)?.[1];
		const receipt = xml.match(/name="receipt" value="([^"]+)"/)?.[1];
		assert.ok(grant && receipt && grant !== receipt);
		assert.ok(!xml.includes(phone) && !xml.includes(env.VOICE_PASSPHRASE));
		return { id, grant, receipt, xml };
	}
	async function join(r: Awaited<ReturnType<typeof reservation>>) {
		const ws = new WebSocket(base.replace("http:", "ws:") + "/relay", {
			headers: { "X-Twilio-Signature": sign(env.PUBLIC_WSS_URL) },
		});
		sockets.push(ws);
		const spoken: string[] = [];
		ws.on("message", (raw) => {
			const frame = JSON.parse(String(raw));
			if (frame.type === "text") spoken.push(frame.token);
		});
		await once(ws, "open");
		const emit = (frame: object) => ws.send(JSON.stringify(frame));
		const prompt = (voicePrompt: string) =>
			emit({ type: "prompt", voicePrompt, last: true });
		const digit = (digit: string) => emit({ type: "dtmf", digit });
		emit({
			type: "setup",
			callSid: r.id,
			customParameters: { grant: r.grant },
		});
		const status = async () => {
			const result = await read(r.receipt);
			assert.equal(result.status, 200);
			return result.json();
		};
		const until = (value: string) =>
			t.waitFor(async () => assert.equal((await status()).status, value), {
				interval: 10,
				timeout: 2000,
			});
		return { ws, spoken, emit, prompt, digit, until, status };
	}
	return { post, reservation, join, read };
}
test("signature, destination, read access and replay checks are scoped to the call", async (t) => {
	const f = await fixture(t);
	for (const forged of ["", "bad"])
		assert.equal((await f.post(sid(), forged)).status, 403);
	const forgedFields: Record<string, string>[] = [
		{ To: phone },
		{ Direction: "outbound-api" },
		{ AccountSid: "other" },
	];
	for (const fields of forgedFields)
		assert.equal((await f.post(sid(), undefined, fields)).status, 403);
	const a = await f.reservation(),
		b = await f.reservation();
	assert.equal(await (await f.post(a.id)).text(), a.xml);
	assert.notEqual(a.grant, b.grant);
	assert.equal((await f.read(a.grant)).status, 403);
	assert.equal((await f.read(a.receipt, "status", "POST")).status, 404);
	assert.equal((await f.read(a.receipt, "evidence")).status, 409);
	const bad = await f.join({ ...a, grant: b.grant });
	await once(bad.ws, "close");
	const c = await f.join(a);
	await c.until("MENU");
	await t.waitFor(() => assert.ok(c.spoken.length > 0), { interval: 5 });
	const replay = await f.join(a);
	await once(replay.ws, "close");
	assert.equal((await f.post(a.id)).status, 403);
	c.digit("3");
	await c.until("CALLING");
	assert.equal((await (await f.read(b.receipt)).json()).status, "WAITING");
	c.ws.close();
	await c.until("EXPIRED_FAIL_CLOSED");
});
test("pending and connected calls share a three-call cap that releases on disconnect", async (t) => {
	const f = await fixture(t);
	const c = await f.join(await f.reservation());
	await c.until("MENU");
	await f.reservation();
	await f.reservation();
	assert.equal((await f.post(sid())).status, 429);
	c.ws.close();
	await c.until("CLOSED");
	assert.equal((await f.post(sid())).status, 200);
});
test("webhook rate limit is enforced before allocating sessions", async (t) => {
	const f = await fixture(t);
	for (let i = 0; i < 12; i++)
		assert.equal((await f.post(sid(), "bad")).status, 403);
	assert.equal((await f.post(sid())).status, 429);
});
for (const [i, choice] of [
	"1",
	"2",
	"3",
	"Card fraud please",
	"Number two",
	"Agent Pay",
].entries()) {
	test(
		"inbound scenario " +
			choice +
			" supports interruption, isolated decisions and signed evidence",
		async (t) => {
			const f = await fixture(t);
			const r = await f.reservation();
			const c = await f.join(r);
			await t.waitFor(() => assert.match(c.spoken.join(""), /Agent911/), {
				interval: 5,
			});
			c.emit({ type: "interrupt" });
			c.prompt("unknown choice");
			c.emit({ type: "prompt", voicePrompt: "three", last: false });
			await c.until("MENU");
			c.emit({ type: "interrupt" });
			if (i < 3) c.digit(choice);
			else c.prompt(choice);
			await c.until("CALLING");
			const details = await c.status();
			assert.equal(details.cents, [42000, 19900, 85000][i % 3]);
			assert.equal((await f.read(r.receipt, "evidence")).status, 409);
			c.emit({ type: "interrupt" });
			c.prompt("What is the amount?");
			await t.waitFor(
				() => assert.ok(c.spoken.some((s) => s.includes("held amount"))),
				{ interval: 5 },
			);
			const approved = i === 4;
			if (approved) {
				c.prompt("approve");
				c.prompt(env.VOICE_PASSPHRASE);
			} else if (i === 0) c.digit("1");
			else c.prompt("No way, stop that right now!");
			await c.until(
				approved ? "APPROVED_VOICE_MANDATE" : "REVOKED_CIRCUIT_BREAKER",
			);
			const res = await f.read(r.receipt, "evidence");
			assert.match(res.headers.get("content-disposition") ?? "", /attachment/);
			assert.equal(res.headers.get("cache-control"), "no-store");
			const packet = await res.json();
			const state = await c.status();
			assert.ok(verifyPacket(packet, state.publicKey));
			assert.equal(packet.data.action, state.status);
			assert.equal(packet.data.charge.cents, details.cents);
			const outputs = JSON.stringify([state, c.spoken, details, packet]);
			for (const value of [
				phone,
				env.TWILIO_PHONE_NUMBER,
				env.VOICE_PASSPHRASE,
				r.id,
				r.grant,
				env.TWILIO_AUTH_TOKEN,
				"transcript",
			])
				assert.ok(!outputs.includes(value));
		},
	);
}

test("failed approval closes the demo without logging caller details or secrets", async (t) => {
	const output: string[] = [];
	for (const method of ["log", "info", "warn", "error"] as const)
		t.mock.method(console, method, (...values: unknown[]) =>
			output.push(JSON.stringify(values)),
		);
	const f = await fixture(t);
	const r = await f.reservation();
	const c = await f.join(r);
	await c.until("MENU");
	c.digit("3");
	await c.until("CALLING");
	c.prompt("approve");
	c.prompt("wrong words");
	c.prompt("another failed attempt");
	await c.until("EXPIRED_FAIL_CLOSED");
	const packet = await (await f.read(r.receipt, "evidence")).json();
	assert.ok(verifyPacket(packet, (await c.status()).publicKey));
	assert.deepEqual(output, []);
	assert.doesNotMatch(
		JSON.stringify(packet),
		/wrong words|another failed attempt/,
	);
});

test("the caller hears a short-lived receipt after deciding and guessing is throttled", async (t) => {
	const f = await fixture(t);
	const r = await f.reservation();
	const c = await f.join(r);
	await c.until("MENU");
	c.digit("3");
	await c.until("CALLING");
	assert.ok(!c.spoken.join("").includes("receipt code"));
	c.digit("1");
	await c.until("REVOKED_CIRCUIT_BREAKER");
	await t.waitFor(
		() => assert.ok(c.spoken.some((text) => text.includes("receipt code"))),
		{ timeout: 1000, interval: 5 },
	);
	const key = c.spoken.join("").split("receipt code")[1].replace(/\D/g, "");
	assert.match(key, /^\d{12}$/);
	assert.equal((await f.read(key, "evidence")).status, 200);
	for (let i = 0; i < 12; i++)
		assert.equal((await f.read("guess")).status, 403);
	assert.equal((await f.read("guess")).status, 429);
});
