import {
	copyFileSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { buildGuides } from "./guides.ts";

// Only explicitly selected browser assets may enter the deployment artifact.
const site = "dist/site/";
rmSync(site, { recursive: true, force: true });
mkdirSync(site);
const read = (file: string) => readFileSync(file, "utf8");
const write = (name: string, value: string) =>
	writeFileSync(site + name, value);
for (const name of [
	"playback",
	"cues",
	"dialogue",
	"conversation",
	"scenarios",
	"signature",
	"browser",
	"preview",
]) {
	const target =
		name === "preview" ? "transport" : name === "browser" ? "app" : name;
	copyFileSync("dist/src/" + name + ".js", site + target + ".js");
}
const font = "node_modules/@fontsource-variable/geist/";
copyFileSync(
	font + "files/geist-latin-wght-normal.woff2",
	site + "geist.woff2",
);
copyFileSync(font + "LICENSE", site + "font-license.txt");
copyFileSync("dist/Agent911.html", site + "Agent911.html");
copyFileSync("public/booking.mp3", site + "booking.mp3");
copyFileSync("public/booking.vtt", site + "booking.vtt");
const tour = read("dist/Agent911.html");
write(
	"walkthrough.html",
	tour
		.replace(
			"</head>",
			`<style>footer a{color:#16533a;font-weight:650;white-space:nowrap}</style></head>`,
		)
		.replace("<footer>", '<footer><a href="./">Full simulator</a>'),
);
write(
	"style.css",
	read("public/style.css").replace("url(/geist.woff2)", "url(./geist.woff2)") +
		read("public/site.css"),
);
const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'none'; media-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'">`;
const html = read("public/index.html")
	.replace("<head>", "<head>" + policy)
	.replace("DEMO_PHRASE", "blue harbor")
	.replace('href="/style.css"', 'href="./style.css"')
	.replace('src="/app.js"', 'src="./app.js"')
	.replace("Offline simulator", "Browser simulator")
	.replace(
		'<a id="portable"',
		'<div class="tour-links"><button type="button" id="audition" aria-pressed="false" aria-label="Preview voice"><svg aria-hidden="true"><use href="#sound"/></svg><span>Preview voice</span></button><a id="tour" href="./walkthrough.html">Guided walkthrough</a><a id="portable"',
	)
	.replace('href="/Agent911.html"', 'href="./Agent911.html"')
	.replace("Offline walkthrough</a>", "Download for offline use</a></div>")
	.replace(
		"</main>",
		`</main><audio id="recorded" preload="none" src="./booking.mp3"><track kind="captions" src="./booking.vtt" srclang="en" label="English"></audio>
 <aside class="site-info"><span>Fictional payments only. Decisions are signed in this tab. No real calls or transfers.</span>
 <nav><a href="./docs/">Documentation</a> <a href="https://github.com/rockaneroll/agent911">Source on GitHub ↗</a></nav></aside>`,
	);
write("index.html", html);
buildGuides(site);
