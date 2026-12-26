import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import { dollars, type Ledger, type Charge } from "./ledger.ts";

export interface Target {
	ledger: Ledger;
	id: string;
}
export interface Input {
	type: string;
	customParameters?: { grant?: string };
	callSid?: string;
	voicePrompt?: string;
	digit?: string;
	last?: boolean;
}

function explain(charge: Charge) {
	const mandate = charge.mandate;
	if (mandate)
		return `${mandate.agent} exceeded its ${dollars(mandate.limit)} limit with a ${dollars(charge.cents)} booking at ${charge.merchant}. ${charge.history}`;
	return `${charge.merchant} requested ${dollars(charge.cents)}. ${charge.history}`;
}

export function conversation(
	ws: WebSocket,
	resolve: (input: Input) => Target | undefined,
	simulation: boolean,
) {
	let target: Target | undefined;
	let confirming = false;
	let speech: NodeJS.Timeout | undefined;
	let timeout = setTimeout(stop, 10000);
	function emit(frame: object) {
		if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
	}
	function cancel() {
		if (speech) clearTimeout(speech);
		speech = undefined;
		if (simulation) emit({ type: "cancel" });
	}
	function state() {
		if (!target) return;
		const { ledger, id } = target;
		const hold = ledger.get(id);
		if (simulation)
			emit({ type: "state", hold, publicKey: ledger.publicKey, confirming });
		if (hold.settlement !== "HELD") {
			clearTimeout(timeout);
			timeout = setTimeout(stop, simulation ? 1000 : 12000);
		}
	}
	function say(token: string, rest?: string) {
		const send = (token: string, last: boolean) => {
			if (target) target.ledger.record(target.id, "Relay: " + token);
			emit({
				type: "text",
				token,
				last,
				interruptible: true,
				preemptible: true,
			});
		};
		send(token, !rest);
		if (rest) speech = setTimeout(() => send(rest, true), 180);
	}
	function stop() {
		clearTimeout(timeout);
		clearTimeout(speech);
		if (target) {
			const { ledger, id } = target;
			target = undefined;
			const hold = ledger.expire(id);
			if (simulation)
				emit({
					type: "state",
					hold,
					publicKey: ledger.publicKey,
					confirming: false,
				});
		}
		ws.close();
	}
	async function receive(frame: Input) {
		if (frame.type === "setup") {
			if (target) return;
			const resolved = resolve(frame);
			if (
				!resolved ||
				resolved.ledger.get(resolved.id).status !== "PENDING_HOLD"
			)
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
			say(
				`Holding ${dollars(charge.cents)} at ${charge.merchant}. `,
				`${explain(charge)} Say freeze or press 1 to block, or say approve to verify.`,
			);
			return;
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
		cancel();
		const text =
			frame.type === "dtmf"
				? "freeze"
				: (frame.voicePrompt ?? "")
						.trim()
						.toLowerCase()
						.replace(/[.!?]+$/, "");
		if (
			/^(?:please )?(?:freeze|block|revoke|cancel|stop|trigger the reverse circuit breaker)(?: (?:everything|this|it|the renewal|the payment|the agent|the mandate))?(?: now)?$/.test(
				text,
			)
		) {
			ledger.record(id, "Caller: freeze");
			ledger.freeze(id);
		} else if (
			!confirming &&
			/^(?:approve|approve this|approve payment|approve this payment)$/.test(
				text,
			)
		) {
			ledger.record(id, "Caller: request approval");
			confirming = true;
			say(
				"To approve this payment, say your passphrase. You can still say freeze.",
			);
		} else if (confirming) {
			ledger.record(id, "Caller: passphrase withheld");
			await ledger.approve(id, text, randomUUID());
			if (ledger.get(id).settlement === "HELD")
				say("Passphrase did not match. One attempt left.");
		} else {
			ledger.record(id, "Caller: context request");
			say(explain(current.charge));
		}
		const result = ledger.get(id);
		if (result.packet) {
			confirming = false;
			say(result.packet.data.summary);
		}
		state();
	}
	ws.on("message", (raw, binary) => {
		if (binary) return stop();
		try {
			void receive(JSON.parse(raw.toString())).catch(stop);
		} catch {
			stop();
		}
	});
	ws.on("close", stop);
	ws.on("error", stop);
}
