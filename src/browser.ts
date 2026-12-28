import { playback } from "./playback.ts";
import { cue } from "./cues.ts";
import { connect, readReceipt } from "./transport.ts";
import { verify } from "./signature.ts";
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
let socket: ReturnType<typeof connect> | undefined;
let active = false;
let menu = false;
const hotline = el<HTMLButtonElement>("#hotline");
const hangup = el<HTMLButtonElement>("#hangup");
const receipt = el(".receipt");
const code = el<HTMLInputElement>("#receiptCode");
const lookup = el<HTMLButtonElement>("#lookup");
const receiptDownload = el<HTMLButtonElement>("#receiptDownload");
const receiptResult = el("#receiptResult");
let reading: AbortController | undefined;
const receiptKeys = new Map<string, { id: string; key: string }>();
function clearReceipt() {
	reading?.abort();
	receiptDownload.hidden = true;
	receiptDownload.onclick = null;
	receiptResult.textContent = "";
	lookup.disabled = false;
}
function showReceipt(value = "") {
	clearReceipt();
	receipt.hidden = !value;
	code.value = value;
	if (value)
		receiptResult.textContent =
			"Private simulation code · Valid for 10 minutes from dial-in.";
}
code.oninput = clearReceipt;
el("#receiptForm").onsubmit = async (e) => {
	e.preventDefault();
	clearReceipt();
	if (!/^\d{12}$/.test(code.value)) {
		receiptResult.textContent = "Enter 12 digits to look up your receipt.";
		return;
	}
	const controller = new AbortController();
	reading = controller;
	lookup.disabled = true;
	try {
		const { state, packet } = await readReceipt(code.value, controller.signal);
		if (controller.signal.aborted) return;
		const anchor = receiptKeys.get(code.value);
		const valid =
			state.publicKey === packet.publicKey &&
			(!anchor || anchor.key === state.publicKey) &&
			state.cents === packet.data.charge.cents &&
			state.settlement ===
				(state.status === "APPROVED_VOICE_MANDATE"
					? "RELEASED"
					: "ROLLED_BACK") &&
			(await verify(
				{ id: anchor?.id ?? packet.data.id, status: state.status, packet },
				state.publicKey,
			).catch(() => false));
		if (controller.signal.aborted) return;
		if (!valid) {
			receiptResult.textContent =
				"Invalid signature. Receipt download blocked.";
			return;
		}
		receiptResult.textContent =
			packet.data.charge.merchant +
			" · " +
			(state.settlement === "RELEASED" ? "Released" : "Rolled back") +
			" · Signature checked";
		receiptDownload.hidden = false;
		receiptDownload.onclick = () => download("decision.json", packet);
	} catch {
		if (!controller.signal.aborted)
			receiptResult.textContent =
				"Receipt unavailable. Check the code and try again.";
	} finally {
		if (!controller.signal.aborted) lookup.disabled = false;
	}
};
function download(name: string, value: unknown) {
	const a = document.createElement("a");
	a.download = name;
	a.href = URL.createObjectURL(
		new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
	);
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

let spoken = false;
let confirming = false;
let interrupted = false;
let started: number | undefined;
function elapsed(start: number) {
	const ms = performance.now() - start;
	return ms < 0.1 ? "<0.1 ms" : ms.toFixed(1) + " ms";
}
function resetTiming() {
	started = undefined;
	el("#latency").textContent = "— ms";
	el("#interruptTime").textContent = "— ms";
}
for (let i = 0; i < 120; i++) el(".grille").append(document.createElement("i"));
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
	bar.setAttribute("rx", "0.5");
	bar.setAttribute("y", String(41 - height / 2));

	wave?.append(bar);
}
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
function emptyPlate() {
	document.body.classList.remove("held", "decided");
	el("#limitBar").hidden = true;
	el("#emptyPlate").hidden = false;
	el("#readout").hidden = true;
	badge("#status", "Idle");
	el("#settlement").textContent = "Not started";
	el("#freeze").classList.remove("tripped");
	el("#freeze span").textContent = "Freeze";
	el("#freeze small").textContent = "Trip breaker [1]";
	el("#question").textContent = "Who charged me?";
}
function inspect(c: Charge, hold: Hold) {
	el("#emptyPlate").hidden = true;
	el("#readout").hidden = false;
	const m = c.mandate;
	document.body.classList.toggle("held", hold.settlement === "HELD");
	document.body.classList.toggle("decided", hold.settlement !== "HELD");
	el("#limitBar").hidden = !m;
	if (m) el("#limitBar i").style.width = (100 * m.limit) / c.cents + "%";
	el("#amount").textContent = money(c.cents);
	el("#merchant").textContent = c.merchant;
	el("#source").textContent = m
		? m.agent + " / " + m.id
		: c.card
			? "Card ••" + c.card
			: "Annual";
	el("#field").textContent = m ? "Limit" : c.card ? "Typical" : "Trial";
	el("#detail").textContent = m
		? money(m.limit)
		: c.card
			? "Under $80"
			: "14 days";
	el("#metric").textContent = m
		? "Over limit"
		: c.card
			? "Prior visits"
			: "Prior paid";
	el("#delta").textContent = m
		? "+" + money(c.cents - m.limit)
		: c.card
			? "None"
			: "$0.00";
	el("#settlement").textContent = {
		HELD: "Pending settlement",
		RELEASED: "Released",
		ROLLED_BACK: "Rolled back",
	}[hold.settlement];
	el("#question").textContent = m
		? "Which agent?"
		: c.card
			? "Which card?"
			: "Billing history?";
	const stamp = el("#stamp");
	const tripped = hold.settlement === "ROLLED_BACK";
	stamp.classList.toggle("emboss", !!tripped);
	stamp.textContent = tripped
		? m
			? "Circuit tripped · Mandate revoked"
			: c.card
				? "Circuit tripped · Card blocked"
				: "Circuit tripped · Renewal blocked"
		: hold.settlement === "RELEASED"
			? "Voice-Signed Mandate issued"
			: m
				? "Prompt injection · Signed limit exceeded"
				: c.card
					? "Unusual spend · First purchase here"
					: "Free trial · Annual renewal due";
	el("#freeze").classList.toggle("tripped", !!tripped);
	el("#freeze span").textContent = tripped ? "Stopped" : "Freeze";
	el("#freeze small").textContent = tripped
		? "Circuit tripped"
		: "Trip breaker [1]";
}
function log(title: string, detail: string, hold?: Hold, publicKey?: string) {
	audit.querySelector(".empty")?.remove();
	const event = document.createElement("div");
	event.className = "event";
	const time = document.createElement("time");
	time.textContent = new Date().toLocaleTimeString("en-GB");
	const body = document.createElement("div");
	const heading = document.createElement("b");
	heading.textContent = title;
	const p = document.createElement("p");
	p.textContent = detail;
	body.append(heading, p);
	event.append(time, body);
	if (hold?.packet) {
		event.classList.add("signed");
		const proof = document.createElement("details");
		proof.className = "proof";
		const summary = document.createElement("summary");
		summary.textContent = "Signed record · Ed25519";
		proof.append(summary);
		const data = hold.packet.data;
		for (const [label, value] of [
			["Transaction", data.id],
			["Decision", data.action],
			["Signed at", new Date(data.at).toISOString()],
			["SHA-256 digest", data.digest],
			["Signature", hold.packet.signature],
		]) {
			const row = document.createElement("p");
			const key = document.createElement("strong");
			key.textContent = label;
			const code = document.createElement("code");
			code.textContent = value;
			row.append(key, code);
			proof.append(row);
		}
		body.append(proof);
		const save = document.createElement("button");
		save.textContent =
			hold.settlement === "RELEASED" ? "Download mandate" : "Download evidence";
		const check = document.createElement("button");
		check.textContent = "Verify Ed25519 Signature";
		const validate = async () => {
			check.disabled = true;
			const valid =
				!!publicKey && (await verify(hold, publicKey).catch(() => false));
			check.classList.toggle("verified", valid);
			save.disabled = !valid;
			event.classList.toggle("valid", valid);
			check.textContent = valid ? "Signature verified" : "Invalid signature";
			return valid;
		};
		check.onclick = validate;
		save.onclick = async () => {
			if (await validate())
				download(hold.id + ".json", { ...hold.packet, publicKey });
		};
		event.append(check, save);
	}
	audit.prepend(event);
	el("#count").textContent = String(audit.childElementCount);
}
function controls(enabled: boolean) {
	active = enabled;
	hotline.disabled = enabled;
	input.placeholder = "Ask about this charge…";
	if (!enabled) hangup.hidden = true;
	for (const control of document.querySelectorAll<HTMLButtonElement>(
		".voice button, .rack button",
	))
		control.disabled = !enabled;
	input.disabled = !enabled;
	for (const button of scenarios) button.disabled = enabled;
	el("#guidance").textContent = enabled
		? "Ask a question or stop the payment."
		: "Select a scenario to start a call.";
}
function flat() {
	wave?.classList.remove("speaking");
	el("#speaking").textContent = active ? "Listening" : "";
}
function speaking() {
	el("#speaking").textContent = "Speaking";
	wave?.classList.add("speaking");
}
const bars = Array.from(wave?.querySelectorAll("rect") ?? []);
const restHeights = bars.map((bar) => Number(bar.getAttribute("height")));
function meter(values?: Uint8Array) {
	if (!values && !wave?.classList.contains("measured")) return;
	wave?.classList.toggle("measured", !!values);
	bars.forEach((bar, i) => {
		let height = restHeights[i];
		if (values) {
			let peak = 0;
			for (let j = i * 8; j < i * 8 + 8; j++)
				peak = Math.max(peak, Math.abs(values[j] - 128));
			height = Math.min(75, 2 + peak * 1.6);
		}
		bar.setAttribute("height", String(height));
		bar.setAttribute("y", String(41 - height / 2));
	});
}
const player = playback(
	(on) => (on ? speaking() : flat()),
	(msg) => {
		notice.textContent = msg;
	},
	meter,
);
const sample = document.querySelector<HTMLButtonElement>("#audition");
let pending = false;
function silence() {
	clearTimeout(ticker);
	pending = false;
	player.stop();
}
function speak(text: string, last = true) {
	interrupted = false;
	clearTimeout(ticker);
	pending = !last;
	if (spoken) {
		if (last) player.play(text);
		return;
	}
	// Text-only rehearsals have no audio stream. Indicate caption activity separately.
	speaking();
	el("#speaking").textContent = "Text";
	ticker = window.setTimeout(flat, Math.min(12000, text.length * 55));
}
function stopMic() {
	const previous = recognition;
	recognition = undefined;
	previous?.abort();
	el("#listen").classList.remove("listening");
	if (notice.textContent?.startsWith("Listening")) notice.textContent = "";
}
function reset() {
	receiptKeys.clear();
	menu = false;
	showReceipt();
	hotline.hidden = false;
	const old = socket;
	socket = undefined;
	old?.close();
	silence();
	if (sample) sample.hidden = false;
	stopMic();
	controls(false);
	resetTiming();
	flat();
	for (const b of scenarios) {
		b.classList.remove("active");
		b.setAttribute("aria-pressed", "false");
	}
	input.value = "";
	notice.textContent = "";
	confirming = false;
	el("#hint").hidden = true;
	emptyPlate();
	badge("#call", "Standby");
	transcript.textContent =
		"During a call, interrupt to ask about a charge. Say “freeze” or press 1 to stop it immediately.";

	const p = document.createElement("div");
	p.className = "empty";
	p.textContent = "No activity yet";
	audit.replaceChildren(p);
	el("#count").textContent = "0";
}
function start(scene: Scene | "hotline") {
	if (active || hotline.disabled) return;
	socket?.close();
	if (sample) sample.hidden = true;
	confirming = false;
	menu = false;
	showReceipt();
	hotline.disabled = true;
	hotline.hidden = scene === "hotline";
	hangup.hidden = scene !== "hotline";
	el("#hint").hidden = true;
	emptyPlate();
	resetTiming();
	stopMic();
	silence();
	notice.textContent = "";
	transcript.textContent = "Opening the local call…";
	input.value = "";
	for (const b of scenarios) {
		b.classList.toggle("active", b.dataset.scene === scene);
		b.setAttribute("aria-pressed", String(b.dataset.scene === scene));
		b.disabled = true;
	}
	badge("#call", "Connecting");
	let done = false;
	let connected = false;
	let trustedKey: string | undefined;
	let append = false;
	const ws = connect(scene, onMessage, onClose);
	socket = ws;
	function onClose(reason?: string) {
		if (socket !== ws || done) return;
		menu = false;
		hotline.hidden = false;
		silence();
		stopMic();
		controls(false);
		el("#hint").hidden = true;
		flat();
		badge("#call", "Call unavailable", "danger");
		if (!connected) emptyPlate();
		else {
			badge("#status", "Disconnected", "danger");
			el("#settlement").textContent = "Unconfirmed";
		}
		transcript.textContent =
			reason ?? "No approval received. Select a scenario to retry.";
		log(
			reason ? "Signing unavailable" : "Call unavailable",
			reason ?? "Connection closed before a decision arrived.",
		);
	}
	function onMessage(data: string) {
		if (socket !== ws || done) return;
		const message = JSON.parse(data);
		if (message.type === "menu") {
			menu = true;
			controls(true);
			input.placeholder = "Say or type 1, 2 or 3…";
			for (const b of scenarios) b.disabled = false;
			for (const b of document.querySelectorAll<HTMLButtonElement>(
				".rack button,.quick button",
			))
				b.disabled = true;
			badge("#call", "Menu", "good");
			el("#guidance").textContent = "Simulation only. Say or press 1, 2 or 3.";
			return;
		}
		if (message.type === "menuTimeout") {
			done = true;
			menu = false;
			controls(false);
			silence();
			stopMic();
			hotline.hidden = false;
			badge("#call", "Call ended");
			transcript.textContent = "Menu timed out. No payment was held.";
			return;
		}
		if (message.type === "cancel") {
			silence();
			append = false;
		}
		if (message.type === "paused") {
			interrupted = true;
			transcript.textContent = "Speech paused. Payment still on hold.";
		}
		if (message.type === "text") {
			transcript.textContent =
				(append ? transcript.textContent : "") + message.token;
			append = !message.last;
			speak(transcript.textContent, message.last);
		}
		if (message.type !== "state") return;
		const hold: Hold = message.hold;
		if (menu) {
			menu = false;
			for (const b of scenarios) {
				const selected = b.dataset.scene === hold.charge.scene;
				b.classList.toggle("active", selected);
				b.setAttribute("aria-pressed", String(selected));
			}
		}
		inspect(hold.charge, hold);
		confirming = message.confirming;
		el("#hint").hidden = !confirming;
		el("#hint b").textContent = confirming
			? (document.body.dataset.phrase ?? "")
			: "";
		if (hold.settlement === "HELD") {
			if (!connected) {
				trustedKey = message.publicKey;
				log(
					"Payment held",
					`${hold.charge.merchant} · ${money(hold.charge.cents)} · Verification call started`,
				);
				if (innerWidth <= 760) el(".voice").scrollIntoView({ block: "center" });
			}
			connected = true;
			controls(true);
			if (confirming) {
				input.placeholder = "Ask or enter demo passphrase…";
				el("#guidance").textContent = "Ask more, verify or freeze.";
			}
			badge("#status", "Pending hold", "warn");
			badge("#call", "On call", "good");
			el<HTMLButtonElement>("#approve").disabled = confirming;
			started = undefined;
		} else if (hold.packet) {
			done = true;
			hotline.hidden = false;
			if (message.receipt && trustedKey)
				receiptKeys.set(message.receipt, { key: trustedKey, id: hold.id });
			showReceipt(message.receipt);
			controls(false);
			stopMic();
			if (!spoken || !wave?.classList.contains("speaking")) flat();
			if (hold.status === "REVOKED_CIRCUIT_BREAKER" && started !== undefined)
				el("#latency").textContent = elapsed(started);
			const approved = hold.settlement === "RELEASED";
			const expired = hold.status === "EXPIRED_FAIL_CLOSED";
			badge(
				"#status",
				approved ? "Approved" : expired ? "Frozen" : "Revoked",
				approved ? "good" : "danger",
			);
			badge("#call", "Call ended");
			transcript.textContent = hold.packet.data.summary;
			log(hold.packet.data.reason, hold.packet.data.summary, hold, trustedKey);
		}
	}
}
function interrupt() {
	stopMic();
	if (!active || interrupted) return;
	interrupted = true;
	const at = performance.now();
	silence();
	el("#interruptTime").textContent = elapsed(at);
	socket?.send(JSON.stringify({ type: "interrupt" }));
	transcript.textContent = menu
		? "Say one for card fraud, two for renewal or three for Agent Pay."
		: confirming
			? "Ask another question, say the demo passphrase or freeze the payment."
			: "Listening. Ask about the merchant, billing history or payment limit.";
	log("Speech interrupted", "The caller took the floor.");
}
function prompt(text: string) {
	if (!active || !text.trim()) return;
	if (menu) input.blur();
	stopMic();
	started = performance.now();
	if (cue(text) !== "acknowledge") silence();
	notice.textContent = "";
	input.value = "";
	socket?.send(
		JSON.stringify(
			(menu && /^\d$/.test(text.trim())) || text.trim() === "1"
				? { type: "dtmf", digit: text.trim() }
				: { type: "prompt", last: true, voicePrompt: text },
		),
	);
}
window.addEventListener("keydown", (event) => {
	if (
		(event.key === "1" || (menu && /^[2-3]$/.test(event.key))) &&
		!(event.target instanceof HTMLInputElement) &&
		!event.repeat &&
		!event.metaKey &&
		!event.ctrlKey &&
		!event.altKey
	)
		prompt(event.key);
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
		notice.textContent = menu
			? "On-device speech unavailable. Select a scenario or type a number."
			: confirming
				? "On-device speech unavailable. Type the demo phrase or use Freeze."
				: "On-device speech unavailable. Type a prompt or use Freeze.";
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
		if (recognition !== mic) return;
		stopMic();
		unavailable();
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
	const waiting = pending;
	silence();
	pending = waiting;
	notice.textContent = "";
	if (spoken && active && !pending && !interrupted)
		speak(transcript.textContent ?? "");
};
hotline.onclick = () => start("hotline");
hangup.onclick = () => {
	socket?.send(JSON.stringify({ type: "error" }));
};
scenarios.forEach((button, i) => {
	button.onclick = () =>
		menu ? prompt(String(i + 1)) : start(button.dataset.scene as Scene);
});

el("#reset").onclick = reset;
for (const id of ["#question", "#risk"]) {
	el(id).onclick = () => {
		if (wave?.classList.contains("speaking")) interrupt();
		prompt(el(id).textContent ?? "");
	};
}
el("#fraud").onclick = () => prompt("Stop it, that's fraud!");
el("#keypad").onclick = () => prompt("1");
el("#freeze").onclick = () => prompt("freeze");
el("#approve").onclick = () => prompt("approve");
el("#interrupt").onclick = interrupt;
el("#listen").onclick = listen;
el("form").onsubmit = (e) => {
	e.preventDefault();
	prompt(input.value);
};
reset();
