import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Marked } from "marked";

const root = "https://rockaneroll.github.io/agent911/";
const source = "https://github.com/rockaneroll/agent911/blob/main/";
const guides = [
	["index", "Quickstart"],
	["architecture", "Architecture"],
	["judge-access", "Access guide"],
	["demo-script", "Demo script"],
	["devpost", "Project entry"],
	["submission-checklist", "Checklist"],
] as const;

const page = (title: string, content: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; font-src 'self'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Agent911</title>
<link rel="icon" href="data:,"><link rel="stylesheet" href="/agent911/docs/guide.css">
</head><body><header><a class="brand" href="/agent911/"><svg aria-hidden="true" viewBox="0 0 36 32"><path d="M0 30 12 2h7L7 30zm10 0L22 2h7L17 30zm10 0 8-18 8 18z"/></svg>Agent911</a>
<a class="launch" href="/agent911/">Open simulator</a></header>
${content}</body></html>`;

function href(name: string) {
	return name === "index" ? "./" : "./" + name + ".html";
}

function guide(file: string) {
	const parser = new Marked<string, string>({
		renderer: {
			html() {
				throw Error("Raw HTML in " + file);
			},
			image() {
				throw Error("Unexpected asset in " + file);
			},
			code({ lang }) {
				if (lang !== "mermaid") return false;
				return `<figure><div>Risk check <b>→</b> Pending hold <b>→</b> Caller questions</div>
    <div><span>Freeze &amp; roll back</span> or <span>Verify &amp; approve</span></div>
    <div>Signed decision</div><figcaption><a href="${source + file}">View full diagram on GitHub ↗</a></figcaption></figure>`;
			},
			link(token) {
				const url = token.href;
				if (url === "http://127.0.0.1:9110") return "<code>" + url + "</code>";
				if (url.startsWith(root)) token.href = "../" + url.slice(root.length);
				else if (url === "../README.md") token.href = "./";
				else if (url.endsWith(".md")) {
					const name = url.replace(/^docs\//, "").slice(0, -3);
					if (!guides.some(([key]) => key === name))
						throw Error("Unknown guide in " + file);
					token.href = href(name);
				} else if (
					/^(?:\.\.\/)?(?:LICENSE|(?:src|scripts|deploy)\/[a-z0-9.-]+)$/.test(url)
				) {
					token.href = source + url.replace(/^\.\.\//, "");
				} else if (!url.startsWith("https://"))
					throw Error("Unexpected link in " + file);
				return false;
			},
		},
	});
	return parser.parse(readFileSync(file, "utf8"), { async: false });
}

export function buildGuides(site: string) {
	mkdirSync(site + "docs");
	copyFileSync("public/guide.css", site + "docs/guide.css");
	for (const [name, title] of guides) {
		const file = name === "index" ? "README.md" : "docs/" + name + ".md";
		const nav = guides
			.map(
				([key, label]) =>
					`<a href="${href(key)}"${key === name ? ' aria-current="page"' : ""}>${label}</a>`,
			)
			.join("");
		writeFileSync(
			site + "docs/" + name + ".html",
			page(
				title,
				`
  <main><nav aria-label="Documentation"><strong>Documentation</strong>${nav}</nav>
  <article>${guide(file)}<footer><a href="../walkthrough.html">Guided walkthrough</a><a href="../Agent911.html" download>Offline copy</a><a href="${source + file}">Source ↗</a></footer></article></main>`,
			),
		);
	}
	writeFileSync(
		site + "404.html",
		page(
			"Page not found",
			`
 <main class="missing"><article><strong>404</strong><h1>Page not found</h1>
 <p>Open the simulator above or <a href="/agent911/docs/">browse the documentation</a>.</p></article></main>`,
		),
	);
}
