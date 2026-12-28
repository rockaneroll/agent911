import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";

const prohibited =
	/(^|\/)(\.en[v].*|engineer[i]ng\.md|agen[t]s?\.md|handoff.*|state\.json.*|dist|coverage|node_modules|.*\.(key|p12|pem|log))(\/|$)/i;
const privateText =
	/[\p{Script=Han}]|\/(?:Use[r]s|ho[m]e)\/|[A-Z]:\\Users\\|(?:gh[pousr]_|github_pat_)[\w]{20,}|(?:sk-|AKIA)[\w-]{16,}|BEGIN (?:\w+ )?PRIVATE KE[Y]|(?:token|secret|password)\s*[:=]\s*['"][\w+/=-]{20,}|\b(?:co-authored-b[y]|generated b[y]|copilo[t]|code[x]|chatgp[t]|claud[e]|open[a]i)\b|\[bo[t]\]/iu;

export function violation(path: string, content: string | Buffer) {
	// One reviewed recording. Check the original bytes in both the worktree and history.
	if (Buffer.isBuffer(content))
		return (
			path !== "public/booking.mp3" ||
			createHash("sha256").update(content).digest("hex") !==
				"ee56bc91a63528ad5d6facfa9ff30af2a1d5bed1fce312f693415c4b41e0ab18"
		);
	if (path === "public/booking.mp3" && content) return true;
	// Apache section 4(d) contains words also used in attribution footers.
	if (path === "LICENSE" && content)
		return (
			createHash("sha256").update(content).digest("hex") !==
			"cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30"
		);
	// Limit provider identifiers to API literals and configuration values.
	if (["src/brain.ts", "tests/brain.test.ts", "README.md"].includes(path)) {
		content = content.replace(
			/https:\/\/api\.open[a]i\.com\/v1\/chat\/completions|["'`]open[a]i["'`]/g,
			"provider",
		);
	}
	return (
		content.includes("\0") ||
		prohibited.test(path) ||
		privateText.test(path) ||
		privateText.test(content)
	);
}
function git(...args: string[]) {
	return execFileSync("git", args, {
		encoding: "utf8",
		maxBuffer: 16 * 1024 * 1024,
	});
}
function check(path: string, getText: () => string | Buffer) {
	if (violation(path, "") || violation(path, getText()))
		throw Error("Remove restricted file or text from " + path);
}
export function readEntry(entry: string) {
	const separator = entry.indexOf("\t");
	if (separator < 0) throw Error("Invalid tree entry");
	return { meta: entry.slice(0, separator), file: entry.slice(separator + 1) };
}
if (import.meta.main) {
	for (const file of git(
		"ls-files",
		"--cached",
		"--others",
		"--exclude-standard",
		"-z",
	)
		.split("\0")
		.filter(Boolean)) {
		check(file, () => {
			if (!lstatSync(file).isFile()) throw Error("Expected a regular file");
			return file === "public/booking.mp3"
				? readFileSync(file)
				: readFileSync(file, "utf8");
		});
	}
	check("commit metadata", () => git("log", "--all", "--format=%an %ae %B"));
	const seen = new Set<string>();
	for (const revision of git("rev-list", "--all")
		.trim()
		.split("\n")
		.filter(Boolean)) {
		for (const entry of git("ls-tree", "-rz", revision)
			.split("\0")
			.filter(Boolean)) {
			if (seen.has(entry)) continue;
			seen.add(entry);
			const { meta, file } = readEntry(entry);
			if (!/^100\d+ blob /.test(meta))
				throw Error("Unexpected repository entry");
			const oid = meta.split(" ")[2];
			check(file, () =>
				file === "public/booking.mp3"
					? execFileSync("git", ["cat-file", "blob", oid])
					: git("cat-file", "blob", oid),
			);
		}
	}
}
