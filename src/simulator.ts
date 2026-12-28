import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Hotline } from "./inbound.ts";
import { Ledger } from "./ledger.ts";
import { createRelay } from "./relay.ts";

export function simulator(menuTimeout = 30000) {
	const phrase = "blue harbor";
	const hotline = new Hotline(phrase, "local");
	const tour = readFileSync("dist/Agent911.html");
	const assets = new Map([
		[
			"/playback.js",
			{ type: "text/javascript", data: readFileSync("dist/src/playback.js") },
		],
		[
			"/cues.js",
			{ type: "text/javascript", data: readFileSync("dist/src/cues.js") },
		],
		[
			"/transport.js",
			{ type: "text/javascript", data: readFileSync("dist/src/transport.js") },
		],
		[
			"/signature.js",
			{ type: "text/javascript", data: readFileSync("dist/src/signature.js") },
		],
		[
			"/",
			{
				type: "text/html",
				data: Buffer.from(
					readFileSync("public/index.html", "utf8").replace(
						"DEMO_PHRASE",
						phrase,
					),
				),
			},
		],
		[
			"/style.css",
			{ type: "text/css", data: readFileSync("public/style.css") },
		],
		[
			"/app.js",
			{ type: "text/javascript", data: readFileSync("dist/src/browser.js") },
		],
		[
			"/geist.woff2",
			{
				type: "font/woff2",
				data: readFileSync(
					"node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
				),
			},
		],
	]);
	return createRelay({
		resolve(scene) {
			if (scene === "hotline") {
				const callSid = "CA" + randomUUID().replaceAll("-", "");
				const session = hotline.reserve(
					new URLSearchParams({
						CallSid: callSid,
						To: "local",
						Direction: "inbound",
					}),
				);
				if (typeof session === "number") return;
				const menu = hotline.bind({
					type: "setup",
					callSid,
					customParameters: { grant: session.grant },
				});
				if (menu) return { ...menu, menuTimeout };
				return;
			}

			if (scene !== "agent" && scene !== "renewal" && scene !== "card") return;
			const id = randomUUID();
			const ledger = new Ledger(phrase);
			ledger.intercept(id, ledger.example(scene));
			return { ledger, id };
		},
		page(req, res) {
			if (req.url?.startsWith("/demo/")) return hotline.read(req, res);
			if (req.url === "/Agent911.html" && req.method === "GET")
				return res
					.writeHead(200, {
						"Content-Type": "text/html; charset=utf-8",
						"Content-Disposition": 'attachment; filename="Agent911.html"',
						"Cache-Control": "no-store",
						"X-Content-Type-Options": "nosniff",
					})
					.end(tour);
			const asset = assets.get(req.url ?? "");
			if (!asset || req.method !== "GET") return res.writeHead(404).end();
			res
				.writeHead(200, {
					"Content-Type": asset.type,
					"X-Content-Type-Options": "nosniff",
					"Cache-Control": "no-store",
					"Content-Security-Policy":
						"default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
				})
				.end(asset.data);
		},
	});
}
if (import.meta.main) {
	const port = Number(process.env.PORT ?? 9110);
	simulator().listen(port, "127.0.0.1", () =>
		console.log(`Simulator listening at http://127.0.0.1:${port}`),
	);
}
