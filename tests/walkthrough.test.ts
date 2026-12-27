import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { chromium } from "playwright";
import { simulator } from "../src/simulator.ts";
import { verifyPacket } from "../src/ledger.ts";

for (const width of [390, 768, 1280]) {
	test("portable judge walkthrough at " + width, {
		timeout: 35000,
	}, async (t) => {
		const browser = await chromium.launch();
		t.after(() => browser.close());
		const page = await browser.newPage({
			viewport: { width, height: 844 },
			offline: true,
		});
		page.setDefaultTimeout(3500);
		const errors: string[] = [];
		page.on("pageerror", (e) => errors.push(e.message));
		page.on("console", (m) => {
			if (m.type() === "error") errors.push(m.text());
		});
		page.on("request", (r) => {
			if (!r.url().startsWith("file:") && !r.url().startsWith("data:"))
				errors.push(r.url());
		});
		page.on("websocket", (s) => errors.push(s.url()));
		await page.goto(pathToFileURL("dist/Agent911.html").href);
		const fits = async () =>
			assert.ok(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= innerWidth,
				),
			);
		await page.getByText("Offline walkthrough", { exact: true }).waitFor();
		assert.ok(await page.locator("#trip").isDisabled());
		assert.ok(await page.locator("#save").isHidden());
		await fits();
		for (const [i, merchant] of [
			"Atlas Supply",
			"Nimbus Studio",
			"Meridian Air",
		].entries()) {
			await page.locator("[data-case]").nth(i).click();
			assert.match(await page.innerText("#caseName"), new RegExp(merchant));
			await page.click("#ask");
			assert.match(
				await page.innerText("#answer"),
				[/4821/, /trial/, /Voyager/][i],
			);
			await fits();
			if (i === 1) await page.click("#exampleApproval");
			else await page.keyboard.press("1");
			await page.click("#verify");
			await page.getByText("Signature verified", { exact: true }).waitFor();
			const download = page.waitForEvent("download");
			await page.click("#save");
			const packet = JSON.parse(
				readFileSync(await (await download).path(), "utf8"),
			);
			assert.equal(packet.data.charge.merchant, merchant);
			assert.equal(
				packet.data.action,
				i === 1 ? "APPROVED_VOICE_MANDATE" : "REVOKED_CIRCUIT_BREAKER",
			);
			assert.ok(verifyPacket(packet, packet.publicKey));
			await fits();
			await page.click("#reset");
			assert.ok(await page.locator("#trip").isDisabled());
			assert.ok(await page.locator("#save").isHidden());
		}
		assert.deepEqual(errors, []);
	});
}
test("standalone evidence fails closed on tampering and needs no configuration", {
	timeout: 15000,
}, async (t) => {
	const raw = readFileSync("dist/Agent911.html", "utf8");
	assert.doesNotMatch(
		raw,
		/PRIVATE KEY|TWILIO_AUTH_TOKEN|LLM_API_KEY|blue harbor|localhost|127\.0\.0\.1/i,
	);
	const browser = await chromium.launch();
	t.after(() => browser.close());
	const page = await browser.newPage();
	page.setDefaultTimeout(3500);
	await page.goto(pathToFileURL("dist/Agent911.html").href);
	await page.setContent(raw);
	await page.locator("[data-case]").nth(2).click();
	await page.click("#trip");
	await page.click("#verify");
	await page.getByText("Signature verified", { exact: true }).waitFor();
	await page.goto(pathToFileURL("dist/Agent911.html").href);
	await page.setContent(raw.replaceAll("Meridian Air", "Changed Airline"));
	await page.locator("[data-case]").nth(2).click();
	await page.click("#trip");
	await page.click("#verify");
	await page.getByText("Invalid signature", { exact: true }).waitFor();
	assert.ok(await page.locator("#save").isHidden());
});
test("the simulator offers the identical portable file and verifies a receipt before export", {
	timeout: 20000,
}, async (t) => {
	const s = simulator().listen(0, "127.0.0.1");
	await once(s, "listening");
	const addr = s.address();
	assert.ok(addr && typeof addr === "object");
	const browser = await chromium.launch();
	t.after(async () => {
		await browser.close();
		s.close();
	});
	const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
	page.setDefaultTimeout(4000);
	const base = "http://127.0.0.1:" + addr.port;
	await page.goto(base);
	const pending = page.waitForEvent("download");
	await page.getByRole("link", { name: "Offline walkthrough" }).click();
	assert.deepEqual(
		readFileSync(await (await pending).path()),
		readFileSync("dist/Agent911.html"),
	);
	await page.click("#hotline");
	await page.getByText(/Say or press one/).waitFor();
	await page.keyboard.press("3");
	await page.getByText("Pending hold", { exact: true }).waitFor();
	const rect = await page.locator("#freeze").boundingBox();
	assert.ok(rect && rect.y >= 0 && rect.y + rect.height <= 844);
	await page.click("#freeze");
	await page.locator("#receiptCode").waitFor();
	await page.locator("#audit .proof summary").first().click();
	assert.match(
		await page.locator("#audit .proof").first().innerText(),
		/[a-f0-9]{64}/,
	);
	assert.ok(
		await page.evaluate(
			() => document.documentElement.scrollWidth <= innerWidth,
		),
	);
	await page.route("**/demo/evidence", async (route) => {
		const response = await route.fetch();
		const packet = await response.json();
		packet.data.at++;
		await route.fulfill({ json: packet });
	});
	await page.click("#lookup");
	await page
		.locator("#receiptResult")
		.getByText(/invalid signature/i)
		.waitFor();
	assert.ok(await page.locator("#receiptDownload").isHidden());
});
test("export cannot bypass the audit verifier", {
	timeout: 16000,
}, async (t) => {
	const s = simulator().listen(0, "127.0.0.1");
	await once(s, "listening");
	const addr = s.address();
	assert.ok(addr && typeof addr === "object");
	const browser = await chromium.launch();
	t.after(async () => {
		await browser.close();
		s.close();
	});
	const page = await browser.newPage();
	page.setDefaultTimeout(3000);
	let downloads = 0;
	page.on("download", () => {
		downloads++;
	});
	await page.routeWebSocket("**/relay**", (ws) => {
		const backend = ws.connectToServer();
		backend.onMessage((raw) => {
			const f = JSON.parse(String(raw));
			if (f.hold?.packet) f.hold.packet.data.at = 0;
			ws.send(JSON.stringify(f));
		});
	});
	await page.goto("http://127.0.0.1:" + addr.port);
	await page.click("[data-scene=card]");
	await page.click("#freeze");
	await page.getByRole("button", { name: "Download evidence" }).click();
	await page.getByText("Invalid signature", { exact: true }).waitFor();
	assert.equal(downloads, 0);
});
