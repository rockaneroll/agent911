import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright";

const root = "https://rockaneroll.github.io/agent911/";
const read = (path: string) => readFileSync(path, "utf8");
const guides = [
	"index.html",
	...readdirSync("docs")
		.filter((f) => f.endsWith(".md"))
		.map((f) => f.replace(/\.md$/, ".html")),
];
const pathFor = (url: string) =>
	"dist/site/" +
	url.slice(root.length) +
	(url.endsWith("/") ? "index.html" : "");

test("deployment depends on checked main and only publishes the static tree", {
	timeout: 2000,
}, () => {
	const flow = read(".github/workflows/pages.yml");
	assert.match(flow, /push:\s+branches: \[main\]/);
	assert.match(flow, /workflow_dispatch:/);
	assert.doesNotMatch(
		flow,
		/pull_request|secrets\.|continue-on-error|always\(\)|write-all|contents: write/,
	);
	assert.match(flow, /cancel-in-progress: false/);
	const [build, deploy] = flow.split("\n  deploy:");
	assert.match(build, /if: github.ref == 'refs\/heads\/main'/);
	assert.doesNotMatch(build, /: write/);
	assert.match(build, /persist-credentials: false/);
	assert.match(
		build,
		/npm ci --ignore-scripts[\s\S]+npm run check[\s\S]+actions\/upload-pages-artifact@\w+\s+with:\s+path: dist\/site\s*$/,
	);
	assert.match(deploy, /needs: build/);
	for (const text of [
		"pages: write",
		"id-token: write",
		"name: github-pages",
		"actions/deploy-pages@",
	])
		assert.ok(deploy.includes(text), text);
	assert.doesNotMatch(deploy, /checkout|run: /);
	for (const row of flow.split("\n").filter((line) => line.includes("uses:")))
		assert.match(row, /actions\/[\w-]+@[a-f0-9]{40}$/);
});

test("all guides have a safe static copy and the original portable file stays intact", {
	timeout: 2000,
}, () => {
	assert.match(
		read("README.md"),
		/https:\/\/rockaneroll\.github\.io\/agent911\//,
	);
	for (const guide of guides) {
		const html = read("dist/site/docs/" + guide);
		assert.match(html, /default-src 'none'/);
		assert.doesNotMatch(
			html,
			/<script|<iframe|\son\w+=|javascript:|language-mermaid|<form|<base |<img/i,
		);
		assert.match(html, /<h1>/);
	}
	assert.equal(read("dist/Agent911.html"), read("dist/site/Agent911.html"));
});

for (const width of [390, 1280])
	test("public navigation, guide links and missing routes at " + width, {
		timeout: 30000,
	}, async (t) => {
		const browser = await chromium.launch();
		t.after(() => browser.close());
		const page = await browser.newPage({ viewport: { width, height: 844 } });
		const errors: string[] = [];
		page.on("pageerror", (e) => errors.push(e.message));
		page.on("console", (m) => {
			if (m.type() === "error") errors.push(m.text());
		});
		page.setDefaultTimeout(3000);
		await page.route("**/*", (r) => {
			const url = r.request().url();
			if (
				!url.startsWith(root) ||
				r.request().method() !== "GET" ||
				!existsSync(pathFor(url))
			) {
				errors.push(url);
				return r.abort();
			}
			return r.fulfill({ path: pathFor(url) });
		});
		await page.goto(root);
		await page.getByRole("link", { name: "Documentation" }).click();
		assert.equal(page.url(), root + "docs/");
		const nav = await page
			.locator("nav [href]")
			.evaluateAll((nodes) => nodes.map((n) => (n as HTMLAnchorElement).href));
		for (const guide of guides) {
			const url = root + "docs/" + (guide === "index.html" ? "" : guide);
			assert.ok(nav.includes(url), guide);
			await page.goto(url);
			assert.equal(await page.locator("nav [aria-current=page]").count(), 1);
			await page.evaluate(() => document.fonts.ready);
			assert.ok(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= innerWidth,
				),
				guide,
			);
			for (const href of await page
				.locator("a")
				.evaluateAll((nodes) =>
					nodes.map((n) => (n as HTMLAnchorElement).href),
				)) {
				assert.match(href, /^https:\/\//);
				if (href.startsWith(root)) assert.ok(existsSync(pathFor(href)), href);
				else assert.notEqual(new URL(href).origin, new URL(root).origin, href);
			}
		}
		await page.getByRole("link", { name: "Open simulator" }).click();
		assert.equal(page.url(), root);
		await page.route(root + "missing/deep/path", (r) =>
			r.fulfill({ path: "dist/site/404.html" }),
		);
		await page.goto(root + "missing/deep/path");
		await page.getByRole("link", { name: "Open simulator" }).click();
		assert.equal(page.url(), root);
		await page.getByText("No activity yet").waitFor();
		assert.deepEqual(errors, []);
	});
