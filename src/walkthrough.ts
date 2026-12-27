import type { verify } from "./signature.ts";
type Decision = Parameters<typeof verify>[0];
interface Sample {
	merchant: string;
	amount: string;
	question: string;
	answer: string;
	warning: string;
	approved: Decision;
	revoked: Decision;
	publicKey: string;
}

// This function is embedded in the portable document with the shared verifier.
export function walkthrough(samples: Sample[], check: typeof verify) {
	const get = (id: string) =>
		document.querySelector<HTMLButtonElement>("#" + id) as HTMLButtonElement;
	const selectors = document.querySelectorAll<HTMLButtonElement>("[data-case]");
	let current: Sample | undefined;
	let decision: Decision | undefined;
	let generation = 0;
	function speak(text: string) {
		get("answer").textContent = text;
		window.speechSynthesis?.cancel();
		if (get("listen").getAttribute("aria-pressed") !== "true") return;
		const voice = window.speechSynthesis
			?.getVoices()
			.find((v) => v.localService && v.lang.startsWith("en"));
		if (!voice) {
			get("listen").textContent = "Text only";
			return;
		}
		const utterance = new SpeechSynthesisUtterance(text);
		utterance.voice = voice;
		window.speechSynthesis.speak(utterance);
	}
	function show(index = -1) {
		generation++;
		current = samples[index];
		decision = undefined;
		selectors.forEach((b, i) => {
			b.setAttribute("aria-pressed", String(i === index));
		});
		get("save").hidden = true;
		get("verify").disabled = false;
		get("verify").textContent = "Verify signature";
		get("proof").hidden = true;
		get("tag").textContent = current ? "On hold" : "Standby";
		get("caseName").textContent = current?.merchant ?? "Choose a payment";
		get("value").textContent = current?.amount ?? "—";
		get("ask").textContent = current?.question ?? "Ask for details";
		for (const id of ["ask", "trip", "exampleApproval"])
			get(id).disabled = !current;
		speak(
			current?.warning ??
				"Start with Agent Pay. A travel agent is trying to spend more than its owner allowed.",
		);
	}
	function decide(approve: boolean) {
		if (!current || decision) return;
		decision = approve ? current.approved : current.revoked;
		get("tag").textContent = approve ? "Approved example" : "Rolled back";
		for (const id of ["ask", "trip", "exampleApproval"])
			get(id).disabled = true;
		get("proof").hidden = false;
		speak(decision.packet?.data.summary ?? "Missing sample");
	}
	selectors.forEach((button, i) => {
		button.onclick = () => show(i);
	});
	get("reset").onclick = () => show();
	get("listen").onclick = () => {
		const on = get("listen").getAttribute("aria-pressed") !== "true";
		get("listen").setAttribute("aria-pressed", String(on));
		get("listen").textContent = on ? "Sound on" : "Sound off";
		speak(get("answer").textContent ?? "");
	};
	get("ask").onclick = () => {
		if (current) speak(current.answer);
	};
	get("trip").onclick = () => decide(false);
	get("exampleApproval").onclick = () => decide(true);
	window.onkeydown = (e) => {
		if (e.key === "1" && !e.repeat && !e.metaKey && !e.altKey && !e.ctrlKey)
			decide(false);
	};
	get("verify").onclick = async () => {
		if (!decision || !current) return;
		const run = generation;
		get("verify").disabled = true;
		const valid = await check(decision, current.publicKey).catch(() => false);
		if (run !== generation) return;
		get("verify").textContent = valid
			? "Signature verified"
			: "Invalid signature";
		get("save").hidden = !valid;
	};
	get("save").onclick = () => {
		if (!decision || !current || get("save").hidden) return;
		const link = document.createElement("a");
		link.download = "signed-example.json";
		link.href = URL.createObjectURL(
			new Blob(
				[
					JSON.stringify(
						{ ...decision.packet, publicKey: current.publicKey },
						null,
						2,
					),
				],
				{ type: "application/json" },
			),
		);
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 5000);
	};
	show();
}
