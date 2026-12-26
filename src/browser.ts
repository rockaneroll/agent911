import type { Charge, Hold, Scene } from "./ledger.ts";

function el<T extends HTMLElement = HTMLElement>(selector: string) {
	const node = document.querySelector<T>(selector);
	if (!node) throw Error("Missing control");
	return node;
}
const input = el<HTMLInputElement>("input");
const audio = el<HTMLButtonElement>("#audio");
const transcript = el("#transcript");
const notice = el("#notice");
const wave = document.querySelector<SVGElement>("#wave");
const svg = "http://www.w3.org/2000/svg";
const audit = el("#audit");
const scenarios = document.querySelectorAll<HTMLButtonElement>("[data-scene]");
const preview: { charge: Charge; phrase: string } = JSON.parse(
	decodeURIComponent(document.body.dataset.preview ?? ""),
);
let socket: WebSocket | undefined;
let active = false;
let spoken = false;
let confirming = false;
let ticker: number | undefined;
let recognition: Recognizer | undefined;

for (let i = 0; i < 126; i++) {
	const bar = document.createElementNS(svg, "rect");
	const x = i / 125;
	const height =
		3 +
		64 *
			Math.sin(Math.PI * x) ** 1.6 *
			(0.22 + 0.78 * Math.sin(x * 17) ** 2) *
			(0.28 + 0.72 * Math.cos(i * 23) ** 2);
	bar.setAttribute("x", String(4 + i * 4.73));
	bar.setAttribute("width", "2.9");
	bar.setAttribute("height", String(height));
	bar.setAttribute("rx", "1.45");
	bar.setAttribute("y", String(41 - height / 2));
	bar.setAttribute("color", `hsl(${192 + Math.abs(x - 0.44) * 108},95%,70%)`);
	wave?.append(bar);
}
function clock() {
	return new Date().toISOString().slice(11, 19);
}
function updateTime() {
	el("#clock").textContent = clock() + " UTC";
}
updateTime();
setInterval(updateTime, 1000);
function badge(id: string, text: string, tone = "") {
	const label = el(id);
	label.textContent = text;
	label.className = "badge " + tone;
}
function money(cents: number) {
	return (cents / 100).toLocaleString("en-US", {
		style: "currency",
		currency: "USD",
	});
}
function inspect(c: Charge, hold?: Hold) {
	const source = c.mandate
		? `${c.mandate.agent} · AP2 / x402`
		: c.card
			? `Card •••• ${c.card}`
			: "Annual subscription";
	el("#amount").textContent = money(c.cents);
	el("#merchant").textContent = c.merchant;
	el("#source").textContent = source;
	el("#field").textContent = c.mandate
		? "Mandate ceiling"
		: c.card
			? "Usual spend"
			: "Billing history";
	el("#detail").textContent = c.mandate
		? money(c.mandate.limit)
		: c.card
			? "Under $80.00"
			: "Free trial only";
	el("#settlement").textContent = hold
		? { HELD: "Pending", RELEASED: "Released", ROLLED_BACK: "Rolled back" }[
				hold.settlement
			]
		: "Not started";
	el("#reason").textContent = c.mandate
		? "Mandate limit exceeded"
		: c.card
			? "Unusual card activity"
			: "Trial converted to paid plan";
	el("#explanation").textContent = c.mandate
		? `${c.mandate.agent} attempted ${money(c.cents - c.mandate.limit)} above its signed limit after a prompt injection.`
		: c.history;
}
function log(title: string, detail: string, hold?: Hold, publicKey?: string) {
	audit.querySelector(".empty")?.remove();
	const event = document.createElement("div");
	event.className = "event";
	const time = document.createElement("time");
	time.textContent = clock();
	const body = document.createElement("div");
	const heading = document.createElement("b");
	heading.textContent = title;
	const p = document.createElement("p");
	p.textContent = detail;
	body.append(heading, p);
	event.append(time, body);
	if (hold?.packet) {
		const download = document.createElement("button");
		download.textContent =
			hold.settlement === "RELEASED" ? "Download mandate" : "Download evidence";
		download.onclick = () => {
			const a = document.createElement("a");
			a.download = hold.id + ".json";
			a.href = URL.createObjectURL(
				new Blob([JSON.stringify({ ...hold.packet, publicKey }, null, 2)], {
					type: "application/json",
				}),
			);
			a.click();
			setTimeout(() => URL.revokeObjectURL(a.href), 5000);
		};
		event.append(download);
	}
	audit.prepend(event);
	el("#count").textContent = String(audit.childElementCount);
}
function controls(enabled: boolean) {
	active = enabled;
	for (const control of document.querySelectorAll<HTMLButtonElement>(
		".voice button",
	))
		control.disabled = !enabled;
	input.disabled = !enabled;
	for (const button of scenarios) button.disabled = enabled;
}
function silence() {
	clearTimeout(ticker);
	wave?.classList.remove("speaking");
	window.speechSynthesis?.cancel();
}
function speak(token: string) {
	wave?.classList.add("speaking");
	clearTimeout(ticker);
	ticker = window.setTimeout(
		() => wave?.classList.remove("speaking"),
		Math.min(12000, token.length * 55),
	);
	if (!spoken) return;
	const voice = window.speechSynthesis
		?.getVoices()
		.find((v) => v.localService && v.lang.startsWith("en"));
	if (!voice) {
		notice.textContent =
			"No local English voice found. Follow the transcript instead.";
		return;
	}
	const speech = new SpeechSynthesisUtterance(token);
	speech.voice = voice;
	window.speechSynthesis.speak(speech);
}
function stopMic() {
	const previous = recognition;
	recognition = undefined;
	previous?.abort();
	el("#listen").classList.remove("listening");
}
function reset() {
	const old = socket;
	socket = undefined;
	old?.close();
	silence();
	stopMic();
	controls(false);
	for (const b of scenarios) b.classList.remove("active");
	input.value = "";
	notice.textContent = "";
	confirming = false;
	el("#hint").hidden = true;
	badge("#status", "Preview");
	badge("#call", "Standby");
	inspect(preview.charge);
	transcript.textContent =
		"Select a scenario to start a call. Interrupt me to ask about the charge, then freeze or approve it.";

	const p = document.createElement("div");
	p.className = "empty";
	p.textContent = "No activity yet";
	audit.replaceChildren(p);
	el("#count").textContent = "0";
}
function start(scene: Scene) {
	if (active) return;
	stopMic();
	silence();
	notice.textContent = "";
	transcript.textContent = "Opening the local call…";
	input.value = "";
	for (const b of scenarios) {
		b.classList.toggle("active", b.dataset.scene === scene);
		b.disabled = true;
	}
	badge("#call", "Connecting");
	let done = false;
	let connected = false;
	let append = false;
	const ws = new WebSocket(`ws://${location.host}/relay?scene=${scene}`);
	socket = ws;
	ws.onopen = () => ws.send(JSON.stringify({ type: "setup" }));
	ws.onclose = () => {
		if (socket !== ws || done) return;
		silence();
		stopMic();
		controls(false);
		el("#hint").hidden = true;
		badge("#call", "Call unavailable", "danger");
		badge("#status", connected ? "Disconnected" : "Preview", "danger");
		if (!connected) inspect(preview.charge);
		else el("#settlement").textContent = "Unconfirmed";
		transcript.textContent =
			"No approval received. Select a scenario to retry.";
		log("Call unavailable", "Connection closed before a decision arrived.");
	};
	ws.onmessage = (event) => {
		if (socket !== ws || done) return;
		const message = JSON.parse(event.data);
		if (message.type === "cancel") {
			silence();
			append = false;
		}
		if (message.type === "text") {
			transcript.textContent =
				(append ? transcript.textContent : "") + message.token;
			append = !message.last;
			speak(message.token);
		}
		if (message.type !== "state") return;
		const hold: Hold = message.hold;
		inspect(hold.charge, hold);
		confirming = message.confirming;
		el("#hint").hidden = !confirming;
		el("#hint b").textContent = preview.phrase;
		if (hold.settlement === "HELD") {
			if (!connected) {
				log(
					"Payment held",
					`${hold.charge.merchant} · ${money(hold.charge.cents)} · Verification call started`,
				);
				if (innerWidth <= 760) el(".voice").scrollIntoView({ block: "center" });
			}
			connected = true;
			controls(true);
			badge("#status", "Pending hold", "warn");
			badge("#call", "On call", "good");
			el<HTMLButtonElement>("#approve").disabled = confirming;
		} else if (hold.packet) {
			done = true;
			controls(false);
			stopMic();
			const approved = hold.settlement === "RELEASED";
			const expired = hold.status === "EXPIRED_FAIL_CLOSED";
			badge(
				"#status",
				approved ? "Approved" : expired ? "Frozen" : "Revoked",
				approved ? "good" : "danger",
			);
			badge("#call", "Call ended");
			transcript.textContent = hold.packet.data.summary;
			log(
				hold.packet.data.reason,
				hold.packet.data.summary,
				hold,
				message.publicKey,
			);
		}
	};
}
function interrupt() {
	if (!active) return;
	silence();
	socket?.send(JSON.stringify({ type: "interrupt" }));
	transcript.textContent =
		"Listening. Ask about the merchant, billing history or payment limit.";
	log("Speech interrupted", "The caller took the floor.");
}
function prompt(text: string) {
	if (!active || !text.trim()) return;
	silence();
	notice.textContent = "";
	input.value = "";
	socket?.send(
		JSON.stringify(
			text.trim() === "1"
				? { type: "dtmf", digit: "1" }
				: { type: "prompt", last: true, voicePrompt: text },
		),
	);
}
window.addEventListener("keydown", (event) => {
	if (
		event.key === "1" &&
		event.target !== input &&
		!event.repeat &&
		!event.metaKey &&
		!event.ctrlKey &&
		!event.altKey
	)
		prompt("1");
});
interface Recognizer {
	processLocally: boolean;
	lang: string;
	onresult: (event: { results: { transcript: string }[][] }) => void;
	onend: () => void;
	onerror: () => void;
	start: () => void;
	abort: () => void;
}
function listen() {
	if (recognition) {
		stopMic();
		return;
	}
	const api = window as Window & {
		SpeechRecognition?: new () => Recognizer;
		webkitSpeechRecognition?: new () => Recognizer;
	};
	const Speech = api.SpeechRecognition ?? api.webkitSpeechRecognition;
	const unavailable = () => {
		notice.textContent =
			"On-device speech unavailable. Type a prompt or use Freeze.";
	};
	if (!Speech) return unavailable();
	const mic = new Speech();
	if (!("processLocally" in mic)) return unavailable();
	interrupt();
	mic.lang = "en-US";
	mic.processLocally = true;
	recognition = mic;
	el("#listen").classList.add("listening");
	notice.textContent = "Listening on this device…";
	mic.onresult = (e) => {
		if (recognition === mic) prompt(e.results[0][0].transcript);
	};
	mic.onerror = () => {
		if (recognition === mic) unavailable();
	};
	mic.onend = () => {
		if (recognition === mic) {
			recognition = undefined;
			el("#listen").classList.remove("listening");
			if (notice.textContent?.startsWith("Listening")) notice.textContent = "";
		}
	};
	try {
		mic.start();
	} catch {
		stopMic();
		unavailable();
	}
}
audio.onclick = () => {
	spoken = !spoken;
	audio.setAttribute("aria-pressed", String(spoken));
	el("#audio span").textContent = spoken ? "Sound on" : "Sound off";
	audio
		.querySelector("use")
		?.setAttribute("href", spoken ? "#sound" : "#muted");
	silence();
	notice.textContent = "";
	if (spoken) speak(transcript.textContent ?? "");
};
for (const button of scenarios)
	button.onclick = () => start(button.dataset.scene as Scene);
el("#reset").onclick = reset;
el("#freeze").onclick = () => prompt("freeze");
el("#approve").onclick = () => prompt("approve");
el("#interrupt").onclick = interrupt;
el("#listen").onclick = listen;
el("form").onsubmit = (e) => {
	e.preventDefault();
	prompt(input.value);
};
reset();
