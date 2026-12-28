import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import test, { type TestContext } from "node:test";
import { chromium } from "playwright";
import { violation } from "../scripts/hygiene.ts";

const root = "https://preview.invalid/agent911/";
const asset = "public/booking.mp3";

test("only the reviewed mono reading may ship as a source audio asset", {
	timeout: 2000,
}, () => {
	const file = readFileSync(asset);
	assert.equal(
		createHash("sha256").update(file).digest("hex"),
		"ee56bc91a63528ad5d6facfa9ff30af2a1d5bed1fce312f693415c4b41e0ab18",
	);
	assert.ok(file.equals(readFileSync("dist/site/booking.mp3")));
	assert.doesNotMatch(file.toString("latin1"), /ID3|https?:\/\//);
	assert.equal(violation(asset, file), false);
	assert.equal(violation("public/other.mp3", file), true);
	const edited = Buffer.from(file);
	edited[14] ^= 1;
	assert.equal(violation(asset, edited), true);
	assert.equal(violation(asset, Buffer.alloc(0)), true);
	assert.equal(violation("public/test.ts", "abc\0def"), true);
});
async function open(t: TestContext, width: number) {
	const b = await chromium.launch();
	const p = await b.newPage({
		offline: true,
		viewport: { width, height: 850 },
	});
	const errors: string[] = [];
	t.after(async () => {
		await b.close();
		assert.deepEqual(errors, []);
	});
	p.setDefaultTimeout(4000);
	p.on("pageerror", (e) => errors.push(e.message));
	p.on("console", (m) => {
		if (m.type() === "error") errors.push(m.text());
	});
	p.on("websocket", (s) => errors.push(s.url()));
	await p.route("**/*", (r) => {
		const url = r.request().url();
		if (!url.startsWith(root) || r.request().method() !== "GET") {
			errors.push(url);
			return r.abort();
		}
		return r.fulfill({
			path: "dist/site/" + (url.slice(root.length) || "index.html"),
		});
	});
	return p;
}
for (const width of [390, 1280])
	test("recorded preview and interruption stop the actual media at " + width, {
		timeout: 25000,
	}, async (t) => {
		const p = await open(t, width);
		await p.goto(root);
		const media = p.locator("#recorded");
		const paused = () =>
			media.evaluate((el) => (el as HTMLMediaElement).paused);
		const playing = () =>
			p.waitForFunction(() => {
				const a = document.querySelector("audio");
				return a && !a.paused && a.currentTime > 0.12;
			});
		await p.getByText("No activity yet").waitFor();
		assert.ok(await paused());
		await p.getByRole("button", { name: "Preview voice" }).click();
		await playing();
		assert.ok(
			await p.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
		);
		await p.locator("#wave.measured").waitFor();
		assert.ok(
			await p.evaluate(
				() => document.querySelectorAll("#audit .event").length === 0,
			),
		);
		const heights = await p.evaluate(async () => {
			const snapshots = new Set<string>();
			for (let i = 0; i < 15; i++) {
				await new Promise(requestAnimationFrame);
				snapshots.add(
					[...document.querySelectorAll("#wave rect")]
						.map((el) => el.getAttribute("height"))
						.join(","),
				);
			}
			return snapshots.size;
		});
		assert.ok(heights > 2);
		await p.getByRole("button", { name: "Stop preview" }).click();
		assert.ok(await paused());
		await p.click("#audio");
		await p.click("[data-scene=agent]");
		await playing();
		assert.match(await p.innerText("#transcript"), /Voyager.*250/);
		await p.getByLabel("Voice prompt").fill("Uh-huh");
		await p.getByLabel("Voice prompt").press("Enter");
		assert.equal(await paused(), false);
		const stop = await p.evaluate(() => {
			const start = performance.now();
			document.getElementById("interrupt")?.click();
			return {
				duration: performance.now() - start,
				paused: document.querySelector("audio")?.paused,
			};
		});
		assert.ok(stop.paused && stop.duration < 150);
		await p.waitForTimeout(400);
		assert.ok(await paused());
		await p.click("#freeze");
		await p.getByText("Revoked", { exact: true }).waitFor();
		await p.click("#reset");
		await p.click("#audition");
		await playing();
		await p.click("[data-scene=renewal]");
		assert.ok(await paused());
		await p.click("#reset");
		assert.ok(await paused());
	});
test("device speech queues complete sentences, chooses local English and discards stale callbacks", {
	timeout: 22000,
}, async (t) => {
	const p = await open(t, 390);
	await p.addInitScript(() => {
		type Utterance = {
			text: string;
			voice?: { name: string };
			onstart?: () => void;
			onend?: () => void;
		};
		const jobs: Utterance[] = [];
		Object.assign(window, { jobs });
		Object.defineProperty(window, "speechSynthesis", {
			value: {
				getVoices: () => [
					{ name: "Online", lang: "en-US", localService: false },
					{ name: "Daniel", lang: "en-GB", localService: true },
					{ name: "Ava (Enhanced)", lang: "en-US", localService: true },
				],
				speak: (speech: Utterance) => {
					jobs.push(speech);
					speech.onstart?.();
				},
				cancel: () => {},
			},
		});
		Object.defineProperty(window, "SpeechSynthesisUtterance", {
			value: class {
				text: string;
				constructor(text: string) {
					this.text = text;
				}
			},
		});
	});
	await p.goto(root);
	await p.click("#audio");
	await p.click("[data-scene=card]");
	const read = () =>
		p.evaluate(() =>
			(
				window as unknown as {
					jobs: { text: string; voice: { name: string } }[];
				}
			).jobs.map((j) => ({ text: j.text, name: j.voice.name })),
		);
	const end = () =>
		p.evaluate(() =>
			(window as unknown as { jobs: { onend: () => void }[] }).jobs
				.at(-1)
				?.onend(),
		);
	await p.waitForTimeout(480);
	const first = await read();
	assert.equal(first.length, 1);
	assert.equal(first[0].name, "Ava (Enhanced)");
	assert.match(first[0].text, /automated security assistant/);
	await end();
	await p.waitForTimeout(540);
	const jobs = await read();
	assert.equal(jobs.length, 2);
	assert.match(jobs[1].text, /420.*Atlas Supply/);
	await p.click("#interrupt");
	await end();
	await p.waitForTimeout(450);
	assert.equal((await read()).length, 2);
	await p.click("#question");
	await p.waitForTimeout(380);
	assert.ok((await read()).length > 2);
	await p.click("#reset");
	await end();
	await p.waitForTimeout(440);
	assert.equal(await p.locator("#wave.speaking").count(), 0);
	assert.ok(await p.evaluate(() => document.querySelector("audio")?.paused));
});
test("muted, cancelled and missing voices never start old audio or disable the breaker", {
	timeout: 18000,
}, async (t) => {
	const p = await open(t, 390);
	await p.addInitScript(() => {
		Object.defineProperty(window, "speechSynthesis", {
			value: {
				getVoices: () => [
					{ name: "Remote", localService: false, lang: "en-US" },
				],
				speak: () => {
					throw Error("Unexpected voice");
				},
				cancel: () => {},
			},
		});
	});
	await p.goto(root);
	await p.click("[data-scene=agent]");
	await p
		.locator("#transcript")
		.filter({ hasText: /Voyager/ })
		.waitFor();
	const notPlaying = () =>
		p.evaluate(() => document.querySelector("audio")?.paused);
	assert.ok(await notPlaying());
	await p.click("#audio");
	await p.waitForFunction(() => !!document.querySelector("audio")?.currentTime);
	await p.click("#audio");
	assert.ok(await notPlaying());
	await p.click("#reset");
	await p.click("#audio");
	await p.click("[data-scene=agent]");
	await p.click("#interrupt");
	await p.waitForTimeout(610);
	assert.ok(await notPlaying());
	await p.click("#question");
	await p
		.locator("#notice")
		.filter({ hasText: /local English voice/i })
		.waitFor();
	await p.click("#freeze");
	await p.getByText("Revoked", { exact: true }).waitFor();
	assert.ok(await notPlaying());
});
test("sample captions follow playback without changing the original standby prompt", {
	timeout: 30000,
}, async (t) => {
	const p = await open(t, 390);
	await p.goto(root);
	const original = await p.innerText("#transcript");
	await p.click("#audition");
	const lines = [
		[0.5, "Hi, this is Agent911, your automated security assistant."],
		[5.1, "I've put an $850 payment to Meridian Air on hold."],
		[10.6, "Voyager tried to book a flight."],
		[12.5, "Its limit is $250."],
		[15.5, "You can say freeze, or press 1."],
	] as const;
	for (const [time, text] of lines) {
		await p.waitForFunction(
			(seconds) =>
				(document.querySelector("audio")?.currentTime ?? 0) >= seconds,
			time,
			{ timeout: 7000 },
		);
		assert.equal(await p.innerText("#transcript"), text);
	}
	await p.click("#audition");
	assert.equal(await p.innerText("#transcript"), original);
	assert.equal(await p.locator("#wave.measured").count(), 0);
});

test("captions and playback guidance match the published rehearsal", {
	timeout: 2000,
}, () => {
	const captions = readFileSync("dist/site/booking.vtt", "utf8");
	assert.equal(captions, readFileSync("public/booking.vtt", "utf8"));
	const script = captions
		.split("\n")
		.filter((s) => s && !s.includes("-->") && s !== "WEBVTT")
		.join(" ");
	assert.equal(
		script,
		"Hi, this is Agent911, your automated security assistant. I've put an $850 payment to Meridian Air on hold. Voyager tried to book a flight. Its limit is $250. You can say freeze, or press 1.",
	);
	assert.match(readFileSync("README.md", "utf8"), /Preview voice.*captions/i);
	assert.match(
		readFileSync("docs/architecture.md", "utf8"),
		/recording.*local English/i,
	);
});

test("suspended playback is cancelled when the held booking expires", {
	timeout: 14000,
}, async (t) => {
	const p = await open(t, 390);
	await p.clock.install();
	await p.goto(root);
	await p.click("#audio");
	await p.click("[data-scene=agent]");
	await p.waitForFunction(
		() => (document.querySelector("audio")?.currentTime ?? 0) > 0.15,
	);
	await p.clock.fastForward(121000);
	await p.getByText("Frozen", { exact: true }).waitFor();
	assert.equal(await p.textContent("#call"), "Call ended");
	assert.ok(await p.evaluate(() => document.querySelector("audio")?.paused));
	assert.equal(await p.locator("#wave.speaking, #wave.measured").count(), 0);
	assert.equal(await p.textContent("#settlement"), "Rolled back");
	await p.clock.fastForward(1200);
	assert.ok(await p.evaluate(() => document.querySelector("audio")?.paused));
});

test("the booking preview cannot replace another charge's decision", {
	timeout: 12000,
}, async (t) => {
	const p = await open(t, 1280);
	await p.goto(root);
	await p.click("[data-scene=renewal]");
	assert.ok(await p.isHidden("#audition"));
	await p.click("#freeze");
	await p.getByText("Revoked", { exact: true }).waitFor();
	assert.ok(await p.isHidden("#audition"));
	assert.match(await p.innerText("#transcript"), /Nimbus/);
	await p.click("#reset");
	await p.click("#audition");
	await p.locator("#wave.measured").waitFor();
	assert.ok(await p.isVisible("#wave"));
});

for (const cause of ["error", "interrupt", "stop"] as const) {
	test("late speech after " + cause + " cannot authorize or revoke a charge", {
		timeout: 14000,
	}, async (t) => {
		const p = await open(t, 390);
		await p.addInitScript(() => {
			Object.defineProperty(window, "SpeechRecognition", {
				value: class {
					processLocally = false;
					start() {
						Object.assign(window, { currentMic: this });
					}
					abort() {}
				},
			});
		});
		await p.goto(root);
		await p.click("[data-scene=agent]");
		await p.click("#approve");
		await p.locator("#hint").waitFor();
		await p.click("#listen");
		const mic = await p.evaluateHandle(
			() =>
				(
					window as unknown as {
						currentMic: {
							onerror: () => void;
							onresult: (e: { results: { transcript: string }[][] }) => void;
						};
					}
				).currentMic,
		);
		if (cause === "error") {
			await mic.evaluate((m) => m.onerror());
			await p
				.locator("#notice")
				.filter({ hasText: /On-device speech unavailable/ })
				.waitFor();
		} else await p.click(cause === "interrupt" ? "#interrupt" : "#listen");
		await mic.evaluate((m) => {
			m.onresult({ results: [[{ transcript: "blue harbor" }]] });
			m.onresult({ results: [[{ transcript: "freeze it" }]] });
		});
		await p.waitForTimeout(250);
		assert.equal(await p.textContent("#status"), "Pending hold");
		assert.equal(await p.locator("#listen.listening").count(), 0);
		assert.doesNotMatch(
			await p.innerText("#notice"),
			/Listening on this device/,
		);
		await p.click("#listen");
		await p.evaluate(() =>
			(
				window as unknown as {
					currentMic: {
						onresult: (e: { results: { transcript: string }[][] }) => void;
					};
				}
			).currentMic.onresult({ results: [[{ transcript: "freeze it" }]] }),
		);
		await p.getByText("Revoked", { exact: true }).waitFor();
	});
}

test("ended holds cannot advertise an active listener after expiry", {
	timeout: 10000,
}, async (t) => {
	const p = await open(t, 1280);
	await p.clock.install();
	await p.goto(root);
	await p.click("#audio");
	await p.click("[data-scene=agent]");
	await p.locator("#wave.measured").waitFor();
	await p.clock.fastForward(121000);
	await p.getByText("Frozen", { exact: true }).waitFor();
	assert.equal(await p.textContent("#speaking"), "");
});
