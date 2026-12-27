import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const read = (name: string) => readFileSync(name, "utf8");

test("the recording and access paths distinguish real calls from the local rehearsal", () => {
	for (const file of [
		"README.md",
		"docs/architecture.md",
		"docs/demo-script.md",
	]) {
		const text = read(file);
		assert.match(text, /inbound hotline rehearsal/i);
		assert.match(text, /model/i);
		assert.match(text, /caller.{0,20}question|caller.{0,20}words/i);
		assert.match(text, /passphrase/i);
		assert.doesNotMatch(
			text,
			/only selected question topics|caller text, secrets|only the topic list/i,
		);
	}
	const guide = read("README.md");
	for (const link of [
		"docs/judge-access.md",
		"docs/submission-checklist.md",
		"npm run dry-run",
	])
		assert.ok(guide.includes(link));
	const arch = read("docs/architecture.md");
	for (const term of [
		"three",
		"3.5-second",
		"500",
		"reply",
		"intent",
		"interrupt",
		"local",
		"deterministic",
	])
		assert.ok(arch.toLowerCase().includes(term), term);
	const script = read("docs/demo-script.md");
	assert.match(script.split(/^## /m)[1], /rehearsal/i);
	assert.match(script, /mute|hide|mask/i);
});
test("the submission checklist keeps publication, calls, deployment and upload pending", () => {
	const checklist = read("docs/submission-checklist.md");
	for (const term of [
		"Apache-2.0",
		"LICENSE",
		"YouTube",
		"under 3 minutes",
		"public",
		"phone",
		"outbound",
		"approval",
		"deploy",
		"Devpost",
		"npm run check",
		"npm run dry-run",
	])
		assert.ok(checklist.includes(term), term);
	assert.doesNotMatch(checklist, /\[x\]|\+\d{8,}/i);
	for (const file of [
		"README.md",
		"docs/judge-access.md",
		"docs/architecture.md",
		"docs/demo-script.md",
		"docs/submission-checklist.md",
	]) {
		for (const [, link] of read(file).matchAll(/\]\(([^)]+)\)/g)) {
			if (!link.startsWith("http"))
				assert.ok(
					existsSync(new URL(link, new URL("../" + file, import.meta.url))),
					link,
				);
		}
	}
});
