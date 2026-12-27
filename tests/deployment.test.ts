import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inbound } from "../src/live.ts";

test("a live listener fails closed without credentials and isolates the health probe", async (t) => {
	const child = spawnSync(process.execPath, ["src/live.ts"], {
		env: { LIVE_MODE: "inbound_demo", ALLOW_LIVE_INBOUND: "yes" },
		encoding: "utf8",
		timeout: 3000,
	});
	assert.equal(child.status, 1);
	assert.match(child.stderr, /Live call unavailable/);
	const { server } = inbound({
		LIVE_MODE: "inbound_demo",
		ALLOW_LIVE_INBOUND: "yes",
		TWILIO_ACCOUNT_SID: "AC" + randomBytes(16).toString("hex"),
		TWILIO_AUTH_TOKEN: randomBytes(16).toString("hex"),
		TWILIO_PHONE_NUMBER: "+12025550112",
		VOICE_PASSPHRASE: "local rehearsal fixture only",
		PUBLIC_WSS_URL: "wss://relay.example/relay",
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => {
		server.close();
	});
	const addr = server.address();
	assert.ok(addr && typeof addr === "object");
	const base = "http://127.0.0.1:" + addr.port;
	const probe = await fetch(base + "/healthz");
	assert.equal(probe.status, 200);
	assert.equal(await probe.text(), "ok");
	assert.equal((await fetch(base + "/voice", { method: "POST" })).status, 403);
	assert.equal((await fetch(base + "/demo/status")).status, 403);
	assert.equal((await fetch(base + "/")).status, 404);
});
test("host unit, access instructions and offline rehearsal command agree", () => {
	const read = (name: string) => readFileSync(name, "utf8");
	const command = JSON.parse(read("package.json")).scripts["dry-run"];
	for (const suite of ["inbound", "deployment"])
		assert.ok(command.includes("tests/" + suite + ".test.ts"));
	const unit = read("deploy/agent911.service");
	assert.match(unit, /dist\/src\/live.js/);
	assert.match(unit, /LIVE_MODE=inbound_demo/);
	assert.doesNotMatch(unit, /ALLOW_PAID_CALL|ALLOW_LIVE_INBOUND=yes/);
	const guide = read("docs/judge-access.md");
	for (const term of [
		"TLS",
		"WebSocket",
		"/healthz",
		"/voice",
		"/relay",
		"/demo/status",
		"/demo/evidence",
		"ALLOW_LIVE_INBOUND",
		"TWILIO_PHONE_NUMBER",
		"TWILIO_AUTH_TOKEN",
		"TWILIO_ACCOUNT_SID",
		"PUBLIC_WSS_URL",
		"VOICE_PASSPHRASE",
		"npm run dry-run",
		"Inbound hotline rehearsal",
		"outbound",
		"approval",
	])
		assert.ok(guide.includes(term), term);
	assert.doesNotMatch(guide, /\+\d{8,}/);
});
