import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chromium, type Page } from "playwright";
import { simulator } from "../src/simulator.ts";

test("instrument palette, type and motion controls are local", () => {
	const css = readFileSync("public/style.css", "utf8");
	for (const name of ["chassis", "well", "ink", "trip", "pine", "glacier"]) {
		assert.match(
			css,
			new RegExp("--" + name + ":\\s*light-dark\\(\\s*oklch\\("),
		);
	}
	for (const item of [
		"prefers-reduced-motion",
		"tabular-nums",
		"text-wrap: balance",
		"0.6875rem",
		"0.08em",
	])
		assert.ok(css.includes(item), item);
	assert.doesNotMatch(css, /https?:|@import|gradient\(/i);
});

async function inspect(page: Page) {
	const issues = await page.evaluate(() => {
		const ctx = document.createElement("canvas").getContext("2d");
		if (!ctx) throw Error("Missing color conversion");
		const errors: string[] = [];
		function luminance(color: string) {
			if (!ctx) throw Error();
			ctx.clearRect(0, 0, 1, 1);
			ctx.fillStyle = color;
			ctx.fillRect(0, 0, 1, 1);
			const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data).map(
				(byte) => {
					const n = byte / 255;
					return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
				},
			);
			return 0.2126 * r + 0.7152 * g + 0.0722 * b;
		}
		function background(node: Element | null): string {
			if (!node) return "white";
			const bg = getComputedStyle(node).backgroundColor;
			return bg === "rgba(0, 0, 0, 0)" || bg === "transparent"
				? background(node.parentElement)
				: bg;
		}
		function check(fg: string, bg: string, minimum: number, label: string) {
			const a = luminance(fg),
				b = luminance(bg);
			const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
			if (ratio < minimum) errors.push(label + " " + ratio.toFixed(2));
		}
		const sizes = new Set<string>();
		if (document.documentElement.scrollWidth > innerWidth)
			errors.push("Horizontal overflow");
		for (const item of document.querySelectorAll<HTMLElement>("body *")) {
			if (!item.checkVisibility() || item.closest("svg")) continue;
			const rect = item.getBoundingClientRect();
			if (!rect.width || !rect.height) continue;
			const style = getComputedStyle(item);
			const bg = background(item);
			const label =
				item.id || item.textContent?.trim().slice(0, 22) || item.tagName;
			if (
				Array.from(item.childNodes).some(
					(n) => n.nodeType === 3 && n.textContent?.trim(),
				) ||
				item.matches("input")
			) {
				sizes.add(style.fontSize);
				const large =
					parseFloat(style.fontSize) >= 24 ||
					(parseFloat(style.fontSize) >= 18.66 &&
						Number(style.fontWeight) >= 700);
				check(style.color, bg, large ? 3 : 4.5, label);
			}
			if (item.matches("button,input,summary")) {
				if (rect.right > innerWidth + 0.5 || rect.left < -0.5)
					errors.push(label + " clipped");
				if (item.matches("input"))
					check(
						getComputedStyle(item, "::placeholder").color,
						bg,
						4.5,
						"placeholder",
					);
				if (parseFloat(style.borderTopWidth) > 0)
					check(
						style.borderTopColor,
						background(item.parentElement),
						3,
						label + " border",
					);
				for (const icon of item.querySelectorAll("svg"))
					check(getComputedStyle(icon).color, bg, 3, label + " symbol");
			}
		}
		if (sizes.size > 5)
			errors.push("Type sizes " + Array.from(sizes).join(", "));
		return errors;
	});
	assert.deepEqual(issues, []);
}

for (const width of [390, 768, 1280]) {
	test("switchboard, contrast and evidence at " + width, {
		timeout: 45000,
	}, async (t) => {
		const server = simulator().listen(0, "127.0.0.1");
		await once(server, "listening");
		t.after(() => {
			server.close();
		});
		const addr = server.address();
		assert.ok(addr && typeof addr === "object");
		const origin = "http://127.0.0.1:" + addr.port;
		const browser = await chromium.launch();
		t.after(() => browser.close());
		const page = await browser.newPage({
			viewport: { width, height: 900 },
			reducedMotion: width === 390 ? "reduce" : "no-preference",
		});
		page.setDefaultTimeout(4000);
		const errors: string[] = [];
		page.on("pageerror", (err) => errors.push(err.message));
		page.on("console", (msg) => {
			if (msg.type() === "error") errors.push(msg.text());
		});
		page.on("websocket", (ws) => {
			if (!ws.url().startsWith(origin.replace("http:", "ws:") + "/"))
				errors.push("External socket");
		});
		await page.route("**/*", (route) => {
			if (
				route
					.request()
					.url()
					.startsWith(origin + "/")
			)
				return route.continue();
			errors.push("External resource");
			return route.abort();
		});
		await page.goto(origin);
		const click = (name: string) =>
			page.getByRole("button", { name, exact: true }).first().click();
		const text = (s: string) =>
			page.getByText(s, { exact: true }).first().waitFor();
		await text("No activity yet");
		await inspect(page);
		assert.equal(await page.locator("details[open]").count(), 0);
		assert.equal(await page.locator("[data-scene]").count(), 3);
		await page.locator("summary").first().click();
		await inspect(page);
		await page.locator("summary").first().click();
		for (const [i, name] of [
			"Agent Pay",
			"Auto-renewal",
			"Card fraud",
		].entries()) {
			await click(name);
			await text("Pending hold");
			await page.waitForSelector("#wave.speaking");
			assert.equal(
				await page.locator("[data-scene][aria-pressed=true]").count(),
				1,
			);
			for (const id of ["#freeze", "#transcript", "#interrupt"])
				assert.ok(await page.locator(id).isVisible());
			await inspect(page);
			await click("Interrupt");
			assert.equal(await page.locator("#wave.speaking").count(), 0);
			assert.match(
				await page.locator("#interruptTime").innerText(),
				/[0-9.]+ ms/i,
			);
			if (i === 0) {
				await click("Which agent?");
				await page
					.locator("#transcript")
					.getByText(/Voyager/)
					.waitFor();
			}
			await click(["Freeze", "Stop it, that's fraud!", "DTMF 1"][i]);
			await text("Revoked");
			assert.equal(await page.locator("#wave.speaking").count(), 0);
			assert.match(await page.locator("#latency").innerText(), /[0-9.]+ ms/i);
			if (!i)
				assert.match(
					await page.locator("#stamp").innerText(),
					/circuit tripped.*mandate revoked/i,
				);
			await inspect(page);
			await click("Verify Ed25519 Signature");
			await page
				.locator("#audit .event")
				.first()
				.getByText("Signature verified", { exact: true })
				.waitFor();
			await inspect(page);
		}
		await click("Agent Pay");
		await text("Pending hold");
		await click("Approve");
		await text("Demo passphrase");
		await inspect(page);
		await page.fill("input", "blue harbor");
		await page.press("input", "Enter");
		await text("Approved");
		await inspect(page);
		await click("Reset demo");
		await click("Card fraud");
		await text("Pending hold");
		await click("Approve");
		await text("Demo passphrase");
		for (const word of ["bad", "wrong"]) {
			await page.fill("input", word);
			await page.press("input", "Enter");
			if (word === "bad") await page.getByText(/One attempt left/).waitFor();
		}
		await text("Frozen");
		await inspect(page);
		await page.routeWebSocket("**/relay**", (ws) => ws.close({ code: 1011 }));
		await click("Agent Pay");
		await text("Call unavailable");
		await inspect(page);
		await click("Reset demo");
		await text("No activity yet");
		assert.deepEqual(errors, []);
	});
}

test("the verifier rejects a decision changed in transit", {
	timeout: 15000,
}, async (t) => {
	const server = simulator().listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => {
		server.close();
	});
	const addr = server.address();
	assert.ok(addr && typeof addr === "object");
	const browser = await chromium.launch();
	t.after(() => browser.close());
	const page = await browser.newPage();
	page.setDefaultTimeout(3500);
	await page.routeWebSocket("**/relay**", (ws) => {
		const backend = ws.connectToServer();
		backend.onMessage((data) => {
			const frame = JSON.parse(String(data));
			if (frame.hold?.packet) frame.hold.packet.data.at++;
			ws.send(JSON.stringify(frame));
		});
	});
	await page.goto("http://127.0.0.1:" + addr.port);
	await page.click("[data-scene=agent]");
	await page.click("#freeze");
	await page.getByRole("button", { name: "Verify Ed25519 Signature" }).click();
	await page.getByText("Invalid signature", { exact: true }).waitFor();
	await inspect(page);
});

for (const width of [390, 768, 1280]) {
	test("neutral plate, hotline guide and single interruption at " + width, {
		timeout: 30000,
	}, async (t) => {
		const server = simulator().listen(0, "127.0.0.1");
		await once(server, "listening");
		const addr = server.address();
		assert.ok(addr && typeof addr === "object");
		const browser = await chromium.launch();
		t.after(async () => {
			await browser.close();
			server.close();
		});
		const page = await browser.newPage({ viewport: { width, height: 900 } });
		page.setDefaultTimeout(4500);
		const errors: string[] = [];
		const frames: string[] = [];
		page.on("pageerror", (e) => errors.push(e.message));
		page.on("console", (m) => {
			if (m.type() === "error") errors.push(m.text());
		});
		page.on("websocket", (ws) =>
			ws.on("framesent", (f) =>
				frames.push(JSON.parse(String(f.payload)).type),
			),
		);
		await page.goto("http://127.0.0.1:" + addr.port);
		await page.getByText("No activity yet").waitFor();
		async function idle() {
			const plate = await page.locator(".plate").innerText();
			assert.match(plate, /no payment on hold/i);
			assert.doesNotMatch(
				plate,
				/preview|\$|Voyager|Meridian|7092|Atlas|Nimbus/i,
			);
			assert.doesNotMatch(
				await page.locator("body").innerText(),
				/judge inbound spec|local unit|UTC|blue harbor/i,
			);
			assert.ok(await page.locator("#freeze").isDisabled());
			await inspect(page);
		}
		await idle();
		for (const name of ["Interrupt", "Approve"])
			assert.equal(
				await page.getByRole("button", { name, exact: true }).count(),
				1,
			);
		await page.click("summary");
		await inspect(page);
		await page.locator("footer a[href='#hotline']").click();
		await page.click("#hotline");
		await page.getByText(/Say or press one/).waitFor();
		await inspect(page);
		await page.keyboard.press("3");
		await page.getByText("Pending hold").waitFor();
		await page.click("#interrupt");
		await page.click("#question");
		await page
			.locator("#transcript")
			.getByText(/Voyager/)
			.waitFor();
		assert.equal(frames.filter((f) => f === "interrupt").length, 1);
		await page.click("#approve");
		await page.getByText("Demo passphrase", { exact: true }).waitFor();
		assert.match(await page.locator("#hint").innerText(), /demo.only/i);
		assert.doesNotMatch(
			await page.locator("#transcript").innerText(),
			/blue harbor/i,
		);
		await inspect(page);
		await page.keyboard.press("1");
		await page.getByText("Revoked", { exact: true }).waitFor();
		await page.click("#lookup");
		await page.waitForSelector("#receiptDownload:visible");
		await inspect(page);
		await page.click("#reset");
		await idle();
		await page.routeWebSocket("**/relay**", (ws) => ws.close({ code: 1011 }));
		await page.click("[data-scene=card]");
		await page.getByText("Call unavailable", { exact: true }).first().waitFor();
		await idle();
		assert.deepEqual(errors, []);
	});
}
