import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import test, { type TestContext } from "node:test";
import { chromium } from "playwright";
import { simulator } from "../src/simulator.ts";
import { verifyPacket } from "../src/ledger.ts";

async function fixture(t: TestContext, menuMs?: number) {
	const server = simulator(menuMs).listen(0, "127.0.0.1");
	await once(server, "listening");
	const address = server.address();
	assert.ok(address && typeof address === "object");
	const host = "http://127.0.0.1:" + address.port;
	const browser = await chromium.launch();
	t.after(async () => {
		await browser.close();
		server.close();
	});
	const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
	page.setDefaultTimeout(4000);
	const errors: string[] = [];
	const requests: string[] = [];
	const frames: string[] = [];
	page.on("pageerror", (err) => errors.push(err.message));
	page.on("console", (m) => {
		if (m.type() === "error") errors.push(m.text());
	});
	page.on("websocket", (ws) => {
		if (!ws.url().startsWith(host.replace("http:", "ws:") + "/relay"))
			errors.push("Unexpected socket");
		ws.on("framesent", (f) => frames.push(String(f.payload)));
	});
	await page.route("**/*", (route) => {
		const url = route.request().url();
		requests.push(url);
		if (url.startsWith(host + "/")) return route.continue();
		errors.push("External request");
		return route.abort();
	});
	await page.goto(host);
	const dial = async () => {
		await page
			.getByRole("button", { name: "Inbound hotline rehearsal" })
			.click();
		await page
			.locator("#transcript")
			.getByText(/Welcome to Agent911/)
			.waitFor();
	};
	const ask = async (value: string) => {
		await page.getByLabel("Voice prompt").fill(value);
		await page.getByLabel("Voice prompt").press("Enter");
	};
	return { host, page, errors, requests, frames, dial, ask };
}
test("rehearse the inbound menu, signed decisions and private read-only receipts", {
	timeout: 45000,
}, async (t) => {
	const { host, page, errors, requests, frames, dial, ask } = await fixture(t);
	const codes = new Set<string>();
	await page.addInitScript(() => {
		Object.defineProperty(window, "SpeechRecognition", {
			value: class {
				processLocally = false;
				onresult?: (event: unknown) => void;
				start() {
					if (!this.processLocally) throw Error();
					this.onresult?.({ results: [[{ transcript: "two" }]] });
				}
				abort() {}
			},
		});
	});
	await page.reload();
	for (const [i, name] of [
		"Atlas Supply",
		"Nimbus Studio",
		"Meridian Air",
	].entries()) {
		await dial();
		assert.ok(await page.locator("#freeze").isDisabled());
		await ask("9");
		await page
			.locator("#transcript")
			.getByText(/Say or press one/)
			.waitFor();
		assert.equal(await page.locator("#receiptCode").isVisible(), false);
		if (!i) await page.keyboard.press("1");
		if (i === 1) await page.click("#listen");
		if (i === 2) await page.click("[data-scene=agent]");
		await page.getByText("Pending hold", { exact: true }).waitFor();
		await page.locator("#merchant").getByText(name).waitFor();
		if (i === 1) {
			await page.click("#approve");
			await page.getByText("Demo passphrase", { exact: true }).waitFor();
			await ask("blue harbor");
		} else if (!i) await page.click("#keypad");
		else await ask("Freeze everything now!");
		await page.locator("#receiptCode").waitFor();
		const key = await page.inputValue("#receiptCode");
		assert.match(key, /^\d{12}$/);
		codes.add(key);
		await page.fill("#receiptCode", "123");
		await page.click("#lookup");
		await page.getByText(/Enter 12 digits/).waitFor();
		await page.fill("#receiptCode", key);
		await page.click("#lookup");
		await page
			.locator("#receiptResult")
			.getByText(i === 1 ? /Released/i : /Rolled back/i)
			.waitFor();
		const pending = page.waitForEvent("download");
		await page.click("#receiptDownload");
		const evidence = JSON.parse(
			await readFile(await (await pending).path(), "utf8"),
		);
		assert.ok(verifyPacket(evidence, evidence.publicKey));
		assert.equal(evidence.data.charge.merchant, name);
		assert.ok(!JSON.stringify([evidence, requests]).includes(key));
		const headers = { Authorization: "Bearer " + key };
		assert.equal(
			(await fetch(host + "/demo/status", { method: "POST", headers })).status,
			404,
		);
		assert.equal((await fetch(host + "/demo/evidence")).status, 403);
		assert.ok(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
		);
	}
	assert.equal(codes.size, 3);
	for (const digit of ["1", "3", "9"])
		assert.ok(
			frames.some(
				(f) => JSON.parse(f).type === "dtmf" && JSON.parse(f).digit === digit,
			),
		);
	assert.ok(frames.some((f) => JSON.parse(f).voicePrompt === "two"));
	for (const route of ["/demo/status", "/demo/evidence"])
		assert.ok(requests.includes(host + route));
	assert.deepEqual(errors, []);
});
test("the rehearsal menu times out with no hold and disconnects roll back", {
	timeout: 20000,
}, async (t) => {
	const { page, errors, dial, ask } = await fixture(t, 1200);
	await dial();
	await page
		.getByText(/Menu timed out/)
		.first()
		.waitFor();
	assert.ok(await page.locator("#freeze").isDisabled());
	assert.ok(!(await page.locator("#receiptCode").isVisible()));
	await dial();
	await ask("three");
	await page.getByText("Pending hold", { exact: true }).waitFor();
	await page.getByRole("button", { name: "Hang up" }).click();
	await page.getByText("Frozen", { exact: true }).waitFor();
	await page.click("#lookup");
	await page
		.locator("#receiptResult")
		.getByText(/rolled back/i)
		.waitFor();
	assert.deepEqual(errors, []);
});
