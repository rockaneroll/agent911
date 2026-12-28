import type { VoiceBrain } from "./brain.ts";
import { routeTurn, type Topic } from "./dialogue.ts";
import { dollars } from "./scenarios.ts";
import type { Ledger, Hold } from "./ledger.ts";

export interface Target {
	ledger: Pick<
		Ledger,
		| "publicKey"
		| "get"
		| "call"
		| "record"
		| "containsPassphrase"
		| "matchesPassphrase"
		| "approve"
	> & {
		freeze(id: string): Hold | Promise<Hold>;
		expire(id: string): Hold | Promise<Hold>;
	};
	id: string;
}
export interface Menu {
	receipt: string;
	menuTimeout?: number;
	select: (frame: Input) => Target | undefined;
	close: () => void;
}
export interface Input {
	type: string;
	customParameters?: { grant?: string };
	callSid?: string;
	voicePrompt?: string;
	digit?: string;
	last?: boolean;
}

export function conversation(
	resolve: (input: Input) => Target | Menu | undefined,
	simulation: boolean,
	brain: VoiceBrain,
	emit: (frame: object) => void,
	close: () => void,
) {
	let target: Target | undefined;
	let menu: Menu | undefined;
	let confirming = false;
	let previous: Topic | undefined;
	let reminder = "";
	const history: string[] = [];
	let speaking: AbortController | undefined;
	let speech: NodeJS.Timeout | undefined;
	let timeout = setTimeout(stop, 10000);
	function cancel() {
		speaking?.abort();
		if (speech) clearTimeout(speech);
		speech = undefined;
		if (simulation) emit({ type: "cancel" });
	}
	function state() {
		if (!target) return;
		const { ledger, id } = target;
		const hold = ledger.get(id);
		if (simulation)
			emit({
				type: "state",
				hold,
				publicKey: ledger.publicKey,
				confirming,
				receipt: hold.packet ? menu?.receipt : undefined,
			});
		if (hold.settlement !== "HELD") {
			clearTimeout(timeout);
			timeout = setTimeout(stop, simulation ? 1000 : menu ? 24000 : 12000);
		}
	}
	function send(token: string, last: boolean) {
		if (target) target.ledger.record(target.id, "Relay: " + token);
		emit({
			type: "text",
			token,
			last,
			interruptible: true,
			preemptible: true,
		});
	}
	function say(token: string, rest?: string) {
		send(token, !rest);
		if (rest) speech = setTimeout(() => send(rest, true), 180);
	}
	let stopped = false;
	async function stop() {
		if (stopped) return;
		stopped = true;
		menu?.close();
		speaking?.abort();
		clearTimeout(timeout);
		clearTimeout(speech);
		if (target) {
			const { ledger, id } = target;
			target = undefined;
			let hold: Hold;
			try {
				hold = await ledger.expire(id);
			} catch {
				// No signed outcome can be shown if the signing operation failed.
				return close();
			}
			if (simulation)
				emit({
					type: "state",
					hold,
					publicKey: ledger.publicKey,
					confirming: false,
					receipt: hold.packet ? menu?.receipt : undefined,
				});
		}
		close();
	}
	function begin(resolved: Target) {
		if (resolved.ledger.get(resolved.id).status !== "PENDING_HOLD")
			return stop();
		target = resolved;
		const { ledger, id } = target;
		const { charge, deadline } = ledger.call(id);
		clearTimeout(timeout);
		timeout = setTimeout(stop, Math.max(0, deadline - Date.now()));
		emit({
			type: "config",
			session: { dtmfDetection: true, interruptible: "any" },
		});
		state();
		reminder = `Holding ${dollars(charge.cents)} at ${charge.merchant}.`;
		say(
			reminder + " ",
			`${charge.mandate ? charge.mandate.agent + " exceeded its " + dollars(charge.mandate.limit) + " limit." : charge.history} Say freeze or press 1 to block, or say approve to verify.`,
		);
	}
	function choices() {
		say(
			"Welcome to Agent911. Choose a simulation. ",
			"Say or press one for card fraud, two for a renewal, or three for Agent Pay.",
		);
	}
	async function receive(frame: Input) {
		if (stopped) return;
		if (frame.type === "setup") {
			if (target || menu) return;
			const resolved = resolve(frame);
			if (!resolved) return stop();
			if ("select" in resolved) {
				menu = resolved;
				clearTimeout(timeout);
				timeout = setTimeout(() => {
					if (simulation) emit({ type: "menuTimeout" });
					stop();
				}, menu.menuTimeout ?? 30000);
				if (simulation) emit({ type: "menu" });
				choices();
				return;
			}
			return begin(resolved);
		}
		if (menu && !target && frame.type !== "error") {
			if (frame.type === "interrupt") return cancel();
			if (
				frame.type !== "dtmf" &&
				(frame.type !== "prompt" || frame.last !== true)
			)
				return;
			cancel();
			const selected = menu.select(frame);
			if (!selected) return choices();
			return begin(selected);
		}
		if (!target || frame.type === "error") return stop();
		const { ledger, id } = target;
		const current = ledger.get(id);
		if (current.settlement !== "HELD") return;
		if (frame.type === "interrupt") {
			cancel();
			ledger.record(id, "Caller: interrupted");
			return;
		}
		if (frame.type === "prompt" && frame.last === false) return;
		if (frame.type === "dtmf" && frame.digit !== "1") return;
		if (frame.type !== "prompt" && frame.type !== "dtmf") return;
		if (
			frame.type === "prompt" &&
			(frame.last !== true || typeof frame.voicePrompt !== "string")
		)
			return stop();
		const utterance =
			frame.type === "dtmf" ? "freeze" : (frame.voicePrompt ?? "").trim();
		const text = utterance.toLowerCase().replace(/[.!?]+$/, "");
		const route = routeTurn(utterance, confirming);
		if (route === "acknowledge") return state();
		cancel();
		const kind =
			confirming && route === "local_answer" && ledger.matchesPassphrase(text)
				? "passphrase"
				: route;
		function freeze() {
			ledger.record(id, "Caller: freeze");
			return ledger.freeze(id);
		}
		function verify() {
			ledger.record(id, "Caller: request approval");
			confirming = true;
			say(
				"To approve this payment, say your passphrase. You can still say freeze.",
			);
		}
		if (kind === "keep_held" && !confirming) {
			say("The payment is still on hold.");
		} else if (kind === "resume") {
			say(reminder);
		} else if (kind === "freeze_now") {
			await freeze();
		} else if (
			kind === "pause" ||
			kind === "keep_held" ||
			kind === "withdraw_paused"
		) {
			if (kind === "withdraw_paused") confirming = false;
			ledger.record(id, "Caller: interrupted");
			if (simulation) emit({ type: "paused" });
		} else if (kind === "withdraw") {
			confirming = false;
			say(
				"Approval is off. The payment is still on hold. Ask a question or say freeze.",
			);
		} else if (kind === "request_approval") {
			verify();
		} else if (kind === "passphrase") {
			ledger.record(id, "Caller: passphrase withheld");
			await ledger.approve(id, text, crypto.randomUUID());
			if (ledger.get(id).settlement === "HELD")
				say("Passphrase did not match. One attempt left.");
		} else {
			ledger.record(id, "Caller: context request");
			const answer = brain.plan(utterance, current.charge, previous, {
				history,
				sensitive: (value) => ledger.containsPassphrase(value),
			});
			previous = answer.topic;
			reminder = answer.fallback;
			if (kind === "local_answer") {
				say(
					answer.fallback +
						(confirming
							? " You can ask more, verify your passphrase, or say freeze."
							: ""),
				);
			} else {
				const controller = new AbortController();
				speaking = controller;
				const proposal = await answer.speak(controller.signal, send);
				if (controller.signal.aborted) return;
				if (proposal === "freeze_now") await freeze();
				if (proposal === "request_approval") verify();
			}
		}
		const result = ledger.get(id);
		if (result.packet) {
			confirming = false;
			const code = menu?.receipt
				.match(/.{3}/g)
				?.map((group) => group.split("").join(" "))
				.join(", ");
			say(
				result.packet.data.summary +
					(code ? " Your private receipt code is " + code + "." : ""),
			);
		}
		state();
	}
	return { receive, stop };
}
