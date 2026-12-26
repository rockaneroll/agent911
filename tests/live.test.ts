import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { spawnSync } from "node:child_process";
import test, { type TestContext } from "node:test";
import { WebSocket } from "ws";
import { configure, prepare } from "../src/live.ts";

const hex = () => randomBytes(16).toString("hex");
const env = {
	TWILIO_ACCOUNT_SID: "AC" + hex(),
	TWILIO_AUTH_TOKEN: hex(),
	TWILIO_PHONE_NUMBER: "+12025550121",
	OWNER_PHONE_NUMBER: "+12025550123",
	PUBLIC_WSS_URL: "wss://voice.example/relay",
	VOICE_PASSPHRASE: "orchard mountain pebble falcon",
	ALLOW_PAID_CALL: "yes",
};
const sid = "CA" + hex();
test("missing values and demo credentials never enable a paid call", () => {
	const result = spawnSync(process.execPath, ["src/live.ts", "agent"], {
		env: {},
		encoding: "utf8",
		timeout: 2500,
	});
	assert.equal(result.status, 1);
	assert.match(result.stderr, /configuration/i);
	for (const key of Object.keys(env)) {
		assert.throws(() => configure({ ...env, [key]: "" }), /configuration/i);
	}
	for (const bad of [
		{ TWILIO_ACCOUNT_SID: "AC123" },
		{ TWILIO_AUTH_TOKEN: "invalid" },
		{ TWILIO_PHONE_NUMBER: "123" },
		{ OWNER_PHONE_NUMBER: env.TWILIO_PHONE_NUMBER },
		{ ALLOW_PAID_CALL: "true" },
		{ VOICE_PASSPHRASE: "blue harbor" },
		{ VOICE_PASSPHRASE: "FREEZE" },
		{ PORT: "123abc" },
		{ PORT: "0" },
		{ PORT: "65536" },
	])
		assert.throws(() => configure({ ...env, ...bad }));
	assert.throws(() => prepare(env, "unknown"));
	assert.deepEqual(configure({ ...env, LLM_API_KEY: hex() }), configure(env));
});
test("reject unsafe WebSocket destinations and injected XML", () => {
	for (const url of [
		"ws://voice.example/relay",
		"wss://voice.example/relay?secret=x",
		"wss://user@voice.example/relay",
		"wss://voice.example/relay#fragment",
		"wss://voice.example/other",
		'wss://voice.example/relay" x="1',
		"wss://127.0.0.1/relay",
		"wss://localhost/relay",
	]) {
		assert.throws(() => configure({ ...env, PUBLIC_WSS_URL: url }));
	}
});
async function session(t: TestContext) {
	const s = prepare(env, "agent");
	s.server.listen(0, "127.0.0.1");
	await once(s.server, "listening");
	t.after(() => {
		s.server.close();
	});
	const addr = s.server.address();
	assert.ok(addr && typeof addr === "object");
	const base = "http://127.0.0.1:" + addr.port;
	const sign = (s: string) =>
		createHmac("sha1", env.TWILIO_AUTH_TOKEN).update(s).digest("base64");
	function post(id: string) {
		const body = new URLSearchParams({
			CallSid: id,
			AccountSid: env.TWILIO_ACCOUNT_SID,
		});
		const signature = sign(
			"https://voice.example/voiceAccountSid" +
				env.TWILIO_ACCOUNT_SID +
				"CallSid" +
				id,
		);
		return fetch(base + "/voice", {
			method: "POST",
			body,
			headers: { "x-twilio-signature": signature },
		});
	}
	return { ...s, base, post, sign };
}
test("one explicitly enabled outbound call, no browser surface and no replay", async (t) => {
	const s = await session(t);
	assert.equal((await fetch(s.base)).status, 404);
	assert.equal((await s.post(sid)).status, 403);
	let requests = 0;
	const send: typeof fetch = async (url, init) => {
		requests++;
		assert.equal(
			String(url),
			"https://api.twilio.com/2010-04-01/Accounts/" +
				env.TWILIO_ACCOUNT_SID +
				"/Calls.json",
		);
		assert.equal(init?.method, "POST");
		assert.equal(
			new Headers(init?.headers).get("Authorization"),
			"Basic " +
				Buffer.from(
					env.TWILIO_ACCOUNT_SID + ":" + env.TWILIO_AUTH_TOKEN,
				).toString("base64"),
		);
		assert.equal(init?.redirect, "error");
		assert.ok(init?.signal);
		const form = new URLSearchParams(String(init?.body));
		assert.equal(form.get("From"), env.TWILIO_PHONE_NUMBER);
		assert.equal(form.get("To"), env.OWNER_PHONE_NUMBER);
		assert.equal(form.get("Url"), "https://voice.example/voice");
		assert.equal(form.get("TimeLimit"), "120");
		assert.ok(!String(form).includes(env.VOICE_PASSPHRASE));
		return Response.json({ sid }, { status: 201 });
	};
	await s.dial(send);
	await assert.rejects(s.dial(send));
	assert.equal(requests, 1);
	assert.equal((await s.post("CA" + hex())).status, 403);
	const xml = await (await s.post(sid)).text();
	assert.equal(xml, await (await s.post(sid)).text());
	const grant = xml.match(/name="grant" value="([^"]+)"/)?.[1];
	assert.ok(grant);
	const ws = new WebSocket(s.base.replace("http:", "ws:") + "/relay", {
		headers: { "x-twilio-signature": s.sign(env.PUBLIC_WSS_URL) },
	});
	t.after(() => ws.terminate());
	await once(ws, "open");
	ws.send(
		JSON.stringify({
			type: "setup",
			callSid: sid,
			customParameters: { grant },
		}),
	);
	await once(ws, "message");
	assert.equal(s.hold().status, "CALLING");
	assert.equal((await s.post(sid)).status, 403);
	ws.close();
	await once(ws, "close");
	await t.waitFor(() => assert.equal(s.hold().status, "EXPIRED_FAIL_CLOSED"), {
		timeout: 1000,
		interval: 5,
	});
	assert.equal(s.hold().settlement, "ROLLED_BACK");
	assert.equal(s.hold().status, "EXPIRED_FAIL_CLOSED");
});
test("invalid response, refusal and network failure roll back with no retry or secret output", async (t) => {
	for (const reply of [
		() => Response.json({ sid: "bad" }),
		() => new Response("denied", { status: 403 }),
		() => {
			throw Error(env.TWILIO_AUTH_TOKEN);
		},
	]) {
		const s = await session(t);
		await assert.rejects(
			s.dial(async () => reply()),
			(e: Error) => !e.message.includes(env.TWILIO_AUTH_TOKEN),
		);
		assert.equal(s.hold().settlement, "ROLLED_BACK");
		await assert.rejects(s.dial(async () => Response.json({ sid })));
	}
});
test("oversized forms and webhook bursts fail closed", async (t) => {
	const s = await session(t);
	assert.equal(
		(
			await fetch(s.base + "/voice", {
				method: "POST",
				body: "x".repeat(17000),
			})
		).status,
		413,
	);
	for (let i = 0; i < 11; i++) assert.equal((await s.post(sid)).status, 403);
	assert.equal((await s.post(sid)).status, 429);
	assert.equal(s.hold().status, "PENDING_HOLD");
});
