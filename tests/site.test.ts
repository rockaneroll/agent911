import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { chromium } from "playwright";
import { verifyPacket } from "../src/ledger.ts";

const root = "https://preview.invalid/agent911/";
const files = readdirSync("dist/site", { recursive: true, encoding: "utf8" });
test("only browser files are publishable", () => {
	for (const name of files) {
		assert.match(name, /^[a-z0-9][a-z0-9./_-]*$/i);
		assert.doesNotMatch(
			name,
			/\.map$|(?:^|\/)(?:node_modules|server|live|ledger|brain|relay|inbound|simulator|vault|checks?|test|\.git|\.env)\b/i,
		);
		if (!/\.(js|css|html)$/.test(name) || name.startsWith("docs/")) continue;
		const body = readFileSync("dist/site/" + name, "utf8");
		assert.doesNotMatch(
			body,
			/PRIVATE KEY|TWILIO_AUTH_TOKEN|LLM_API_KEY|DEMO_PHRASE|node:crypto|api\.twilio\.com|localhost|127\.0\.0\.1|new WebSocket\(/i,
		);
	}
	for (const file of [
		"index.html",
		"Agent911.html",
		"walkthrough.html",
		"geist.woff2",
		"font-license.txt",
	])
		assert.ok(files.includes(file), file);
	assert.match(
		readFileSync("dist/site/index.html", "utf8"),
		/connect-src 'none'/,
	);
});
async function open(t: TestContext, width: number) {
	const browser = await chromium.launch();
	const p = await browser.newPage({ viewport: { width, height: 844 } });
	p.setDefaultTimeout(4000);
	const errors: string[] = [];
	t.after(async () => {
		await browser.close();
		assert.deepEqual(errors, []);
	});
	p.on("pageerror", (e) => errors.push(e.message));
	p.on("console", (m) => {
		if (m.type() === "error") errors.push(m.text());
	});
	p.on("websocket", (s) => errors.push(s.url()));
	await p.route("**/*", async (r) => {
		const url = r.request().url();
		const file = url.slice(root.length) || "index.html";
		if (
			!url.startsWith(root) ||
			!files.includes(file) ||
			r.request().method() !== "GET" ||
			["fetch", "xhr"].includes(r.request().resourceType())
		) {
			errors.push(url);
			return r.abort();
		}
		await r.fulfill({ path: "dist/site/" + file });
	});
	return p;
}
for (const width of [390, 768, 1280]) {
	test("static console needs no backend at " + width, {
		timeout: 30000,
	}, async (t) => {
		const p = await open(t, width);
		await p.goto(root);
		const say = async (s: string) => {
			const input = p.getByLabel("Voice prompt");
			await input.fill(s);
			await input.press("Enter");
		};
		const heard = (re: RegExp) =>
			p.locator("#transcript").filter({ hasText: re }).waitFor();
		const fits = async () =>
			assert.ok(
				await p.evaluate(
					() => document.documentElement.scrollWidth <= innerWidth,
				),
			);
		await p.getByText("No activity yet").waitFor();
		await fits();
		await p.click("#hotline");
		await heard(/Say or press one/);
		await p.keyboard.press("3");
		await p.getByText("Pending hold", { exact: true }).waitFor();
		await p.click("#interrupt");
		await say("Who's the agent");
		await heard(/Voyager/);
		await say("Stop the sound");
		await heard(/Speech paused/);
		await say("How far over the limit?");
		await heard(/600/);
		await say("Stop talking please freeze this payment");
		await p.getByText("Revoked", { exact: true }).waitFor();
		await p.click("#lookup");
		await p.locator("#receiptDownload").waitFor();
		const d = p.waitForEvent("download");
		await p.click("#receiptDownload");
		const first = JSON.parse(readFileSync(await (await d).path(), "utf8"));
		assert.ok(verifyPacket(first, first.publicKey));
		assert.equal(first.data.action, "REVOKED_CIRCUIT_BREAKER");
		assert.match(first.data.summary, /revoked.*blocked.*rolled back/i);
		await fits();
		await p.click("#reset");
		await p.click("[data-scene=renewal]");
		await p.click("#approve");
		await p.locator("#hint").waitFor();
		await say("Who's the merchant");
		await heard(/Nimbus/);
		await p.click("#question");
		await heard(/14-day/);
		await say("Cancel approval and stop talking");
		await p.locator("#hint").waitFor({ state: "hidden" });
		await p.click("#approve");
		await p.locator("#hint").waitFor();
		await say("blue harbor");
		await p.getByText("Approved", { exact: true }).waitFor();
		const m = p.waitForEvent("download");
		await p.getByText("Download mandate", { exact: true }).first().click();
		const second = JSON.parse(readFileSync(await (await m).path(), "utf8"));
		assert.equal(second.data.action, "APPROVED_VOICE_MANDATE");
		assert.notEqual(first.publicKey, second.publicKey);
		assert.ok(verifyPacket(second, second.publicKey));
		assert.ok(!JSON.stringify(second).includes("blue harbor"));
		await p.click("[data-scene=card]");
		await p.click("#approve");
		await p.locator("#hint").waitFor();
		await say("wrong phrase");
		await heard(/One attempt/);
		await say("wrong again");
		await p.getByText("Frozen", { exact: true }).waitFor();
		await p
			.getByText("Verify Ed25519 Signature", { exact: true })
			.first()
			.click();
		await p
			.locator("#audit .event")
			.first()
			.getByText("Signature verified")
			.waitFor();
		await fits();
		await p.click("#reset");
		await p.click("#tour");
		await p.locator('[data-case="agent"]').click();
		await p.click("#trip");
		await p.click("#verify");
		await p.getByText("Signature verified", { exact: true }).waitFor();
		await p.getByRole("link", { name: "Full simulator" }).click();
		await p.getByText("No activity yet").waitFor();
		await fits();
	});
}
test("the public simulator expires holds and handles missing signing support", {
	timeout: 20000,
}, async (t) => {
	const p = await open(t, 390);
	await p.clock.install();
	await p.goto(root);
	await p.click("[data-scene=card]");
	await p.getByText("Pending hold", { exact: true }).waitFor();
	await p.clock.fastForward(121000);
	await p.getByText("Frozen", { exact: true }).waitFor();
	await p.click("#reset");
	await p.evaluate(() => {
		Object.defineProperty(crypto, "subtle", { value: undefined });
	});
	await p.click("[data-scene=card]");
	await p.getByText("Call unavailable", { exact: true }).waitFor();
	assert.ok(await p.locator("#approve").isDisabled());
});

test("a pending browser signature cannot release a frozen payment", {
	timeout: 16000,
}, async (t) => {
	const p = await open(t, 390);
	await p.goto(root);
	await p.click('[data-scene="agent"]');
	await p.click("#approve");
	await p.locator("#hint").waitFor();
	await p.evaluate(() => {
		const sign = crypto.subtle.sign.bind(crypto.subtle);
		let first = true;
		crypto.subtle.sign = async (...args: Parameters<SubtleCrypto["sign"]>) => {
			if (first) {
				first = false;
				document.querySelector<HTMLButtonElement>("#freeze")?.click();
				await new Promise((resolve) => setTimeout(resolve, 80));
			}
			return sign(...args);
		};
	});
	await p.getByLabel("Voice prompt").fill("blue harbor");
	await p.click("#send");
	await p.getByText("Revoked", { exact: true }).waitFor();
	await p.waitForTimeout(250);
	assert.equal(await p.locator("#audit .signed").count(), 1);
	assert.equal(await p.getByText("Approved", { exact: true }).count(), 0);
});
test("if signing fails at timeout the console closes without offering an approval", {
	timeout: 16000,
}, async (t) => {
	const p = await open(t, 768);
	await p.clock.install();
	await p.goto(root);
	await p.click('[data-scene="renewal"]');
	await p.getByText("Pending hold", { exact: true }).waitFor();
	await p.evaluate(() => {
		crypto.subtle.sign = async () => {
			throw Error("Unavailable");
		};
	});
	await p.clock.fastForward(121000);
	await p
		.locator("#call")
		.filter({ hasText: /unavailable/i })
		.waitFor();
	assert.ok(await p.locator("#approve").isDisabled());
	assert.equal(await p.locator(".signed").count(), 0);
});
