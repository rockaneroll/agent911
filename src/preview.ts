import { conversation, type Target } from "./conversation.ts";
import { localAnswer } from "./dialogue.ts";
import { choose, describe, example } from "./scenarios.ts";
import type { Hold, Packet, Scene } from "./ledger.ts";
import type { Connect, Readout } from "./transport.ts";
import { verify } from "./signature.ts";

const bytes = (value: unknown) =>
	new TextEncoder().encode(JSON.stringify(value));
const base64 = (value: ArrayBuffer) =>
	btoa(String.fromCharCode(...new Uint8Array(value)));
const receipts = new Map<string, { until: number; value: Readout }>();

export async function readReceipt(code: string): Promise<Readout> {
	const saved = receipts.get(code);
	if (!saved || saved.until <= Date.now()) throw Error("Receipt unavailable");
	return saved.value;
}
document
	.querySelector("#reset")
	?.addEventListener("click", () => receipts.clear());

// Each rehearsal signs fictional decisions with a new, non-exportable browser key.
async function prepare() {
	const keys = (await crypto.subtle.generateKey("Ed25519", false, [
		"sign",
		"verify",
	])) as CryptoKeyPair;
	const sign = async (value: unknown) =>
		base64(await crypto.subtle.sign("Ed25519", keys.privateKey, bytes(value)));
	const encoded = base64(await crypto.subtle.exportKey("spki", keys.publicKey));
	const publicKey = `-----BEGIN PUBLIC KEY-----\n${encoded}\n-----END PUBLIC KEY-----\n`;
	const agent = example("agent", () => "");
	const mandate = agent.mandate;
	if (!mandate) throw Error("Missing example");
	const { id, limit, agent: name } = mandate;
	mandate.signature = await sign({ id, agent: name, limit });
	return (scene: Scene): Target => {
		const charge = scene === "agent" ? agent : example(scene, () => "");
		const hold: Hold = {
			id: crypto.randomUUID(),
			charge,
			status: "PENDING_HOLD",
			settlement: "HELD",
			deadline: Date.now() + 120000,
			attempts: 0,
			transcript: [],
		};
		let revision = 0;
		let closing = false;
		async function finish(
			action: Packet["data"]["action"],
			reason: string,
		): Promise<Hold> {
			if (hold.packet || closing) return hold;
			const approved = action === "APPROVED_VOICE_MANDATE";
			if (!approved) closing = true;
			const ticket = ++revision;
			const turns = hold.transcript.length;
			const at = Date.now();
			const digest = new Uint8Array(
				await crypto.subtle.digest(
					"SHA-256",
					bytes([hold.transcript, at, action]),
				),
			);
			const data = {
				id: hold.id,
				charge,
				at,
				action,
				reason,
				summary: describe(charge, approved),
				digest: Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join(
					"",
				),
			};
			const packet = { data, signature: await sign(data) };
			if (!(await verify({ id: hold.id, status: action, packet }, publicKey)))
				throw Error("Signature unavailable");
			if (ticket !== revision) return hold;
			if (
				approved &&
				(turns !== hold.transcript.length || Date.now() >= hold.deadline)
			)
				return finish("EXPIRED_FAIL_CLOSED", "Approval interrupted or expired");
			hold.packet = packet;
			hold.status = action;
			hold.settlement = approved ? "RELEASED" : "ROLLED_BACK";
			return hold;
		}
		const matches = (text: string) => text === document.body.dataset.phrase;
		return {
			id: hold.id,
			ledger: {
				publicKey,
				get: () => hold,
				call() {
					hold.status = "CALLING";
					return hold;
				},
				record(_, line) {
					if (!closing && !hold.packet) hold.transcript.push(line);
				},
				containsPassphrase: matches,
				matchesPassphrase: matches,
				freeze: () =>
					finish("REVOKED_CIRCUIT_BREAKER", "Owner requested a freeze"),
				expire: () => finish("EXPIRED_FAIL_CLOSED", "Call ended"),
				async approve(_, text) {
					if (closing || hold.packet) return hold;
					if (matches(text))
						return finish("APPROVED_VOICE_MANDATE", "Passphrase verified");
					if (++hold.attempts >= 2)
						return finish("EXPIRED_FAIL_CLOSED", "Two failed attempts");
					return hold;
				},
			},
		};
	};
}
function receiptCode() {
	let code: string;
	do {
		code = Array.from(crypto.getRandomValues(new Uint32Array(3)), (n) =>
			String(1000 + (n % 9000)),
		).join("");
	} while (receipts.has(code));
	return code;
}
export const connect: Connect = (scene, receive, disconnected) => {
	let closed = false;
	let call: ReturnType<typeof conversation> | undefined;
	const until = Date.now() + 600000;
	function close() {
		if (closed) return;
		closed = true;
		disconnected(
			"Browser signing unavailable. Use a current browser with Ed25519 support or open the guided walkthrough.",
		);
		void call?.stop().catch(() => {});
	}
	function deliver(frame: object) {
		if (closed) return;
		if (
			"hold" in frame &&
			"receipt" in frame &&
			typeof frame.receipt === "string" &&
			"publicKey" in frame &&
			typeof frame.publicKey === "string"
		) {
			const { settlement, charge, status, packet } = frame.hold as Hold;
			const publicKey = frame.publicKey;
			const code = frame.receipt;
			if (packet) {
				receipts.set(code, {
					until,
					value: {
						state: { settlement, cents: charge.cents, status, publicKey },
						packet: { ...packet, publicKey },
					},
				});
				window.setTimeout(
					() => {
						if (receipts.get(code)?.until === until) receipts.delete(code);
					},
					Math.max(0, until - Date.now()),
				);
			}
		}
		receive(JSON.stringify(frame));
	}
	void prepare()
		.then((create) => {
			if (closed) return;
			call = conversation(
				() =>
					scene !== "hotline"
						? create(scene)
						: {
								receipt: receiptCode(),
								select(input) {
									const choice = choose(input);
									if (choice) return create(choice);
								},
								close() {},
							},
				true,
				{
					plan(text, charge, previous) {
						const { topic, fallback } = localAnswer(text, charge, previous);
						return {
							intent: "answer_context",
							topic,
							fallback,
							async speak(signal, emit) {
								if (!signal.aborted) emit(fallback, true);
								return undefined;
							},
						};
					},
				},
				deliver,
				close,
			);
			return call.receive({ type: "setup" });
		})
		.catch(close);
	return {
		send(data) {
			if (!call) return close();
			void call.receive(JSON.parse(data)).catch(close);
		},
		close,
	};
};
