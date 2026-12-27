import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (file: string) => readFileSync(file, "utf8");

test("judges can distinguish the sample file from the interactive simulator", () => {
	for (const file of [
		"README.md",
		"docs/judge-access.md",
		"docs/architecture.md",
	]) {
		const text = read(file);
		for (const label of [
			"Agent911.html",
			"pre-signed",
			"simulator",
			"Stop talking",
			"passphrase",
		])
			assert.ok(text.includes(label), file + " needs " + label);
	}
	assert.match(read("docs/architecture.md"), /before export/i);
	assert.match(read("docs/judge-access.md"), /invalid signature/i);
	assert.match(read("docs/demo-script.md"), /voiceover/i);
});
test("entry copy describes reproducible outcomes and names the simulated boundaries", () => {
	const entry = read("docs/devpost.md");
	for (const term of [
		"$850",
		"$250",
		"$600",
		"$420",
		"$199",
		"Twilio ConversationRelay",
		"AP2",
		"x402",
		"Ed25519",
		"simulator",
		"local ledger",
		"passphrase",
		"Agent911.html",
		"Apache-2.0",
		"https://github.com/rockaneroll/agent911",
	])
		assert.ok(entry.includes(term), term);
	assert.doesNotMatch(
		entry,
		/blue harbor|\d{12}|\+\d{8,}|TBD|TODO|youtube\.com/i,
	);
	for (const file of ["README.md", "docs/submission-checklist.md"])
		assert.ok(read(file).includes("devpost.md"));
});
