import { randomUUID, randomInt } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Input, Menu, Target } from "./conversation.ts";
import { Ledger, type Scene } from "./ledger.ts";

interface Session {
	grant: string;
	receipt: string;
	phase: "WAITING" | "MENU" | "CLOSED";
	target?: Target;
}
function choose(frame: Input): Scene | undefined {
	const words =
		frame.type === "dtmf"
			? frame.digit
			: frame.type === "prompt" && frame.last === true
				? frame.voicePrompt
				: undefined;
	if (typeof words !== "string") return;
	const options = [
		/\b(1|one|card|credit)\b/i,
		/\b(2|two|renewal|subscription|trial)\b/i,
		/\b(3|three|agent|booking)\b/i,
	];
	const matches = options.map((re) => re.test(words));
	if (matches.filter(Boolean).length !== 1) return;
	return (["card", "renewal", "agent"] as const)[matches.indexOf(true)];
}

export class Hotline {
	#misses = 0;
	#window = Date.now();
	readonly #calls = new Map<string, Session>();
	readonly #phrase: string;
	readonly #destination: string;
	constructor(phrase: string, destination: string) {
		this.#phrase = phrase;
		this.#destination = destination;
	}
	reserve(body: URLSearchParams) {
		const sid = body.get("CallSid") ?? "";
		if (
			!/^CA[a-f0-9]{32}$/i.test(sid) ||
			body.get("Direction") !== "inbound" ||
			body.get("To") !== this.#destination
		)
			return 403;
		const existing = this.#calls.get(sid);
		if (existing) return existing.phase === "WAITING" ? existing : 403;
		if (
			Array.from(this.#calls.values()).filter((s) => s.phase !== "CLOSED")
				.length >= 3
		)
			return 429;
		let receipt: string;
		do {
			receipt = String(randomInt(100000000000, 1000000000000));
		} while (
			Array.from(this.#calls.values()).some((s) => s.receipt === receipt)
		);
		const session: Session = {
			grant: randomUUID(),
			receipt,
			phase: "WAITING",
		};
		this.#calls.set(sid, session);
		setTimeout(() => {
			if (session.phase === "WAITING") session.phase = "CLOSED";
		}, 30000).unref();
		setTimeout(() => this.#calls.delete(sid), 600000).unref();
		return session;
	}
	bind(input: Input): Menu | undefined {
		const session = this.#calls.get(input.callSid ?? "");
		if (
			!session ||
			session.phase !== "WAITING" ||
			session.grant !== input.customParameters?.grant
		)
			return;
		session.phase = "MENU";
		return {
			receipt: session.receipt,
			select: (frame) => {
				const scene = choose(frame);
				if (!scene || session.target || session.phase !== "MENU") return;
				const ledger = new Ledger(this.#phrase);
				const id = randomUUID();
				ledger.intercept(id, ledger.example(scene));
				session.target = { ledger, id };
				return session.target;
			},
			close: () => {
				session.phase = "CLOSED";
			},
		};
	}
	read(req: IncomingMessage, res: ServerResponse) {
		if (
			req.method !== "GET" ||
			(req.url !== "/demo/status" && req.url !== "/demo/evidence")
		)
			return res.writeHead(404).end();
		res.setHeader("Cache-Control", "no-store");
		if (Date.now() - this.#window >= 60000) {
			this.#window = Date.now();
			this.#misses = 0;
		}
		if (this.#misses >= 12) return res.writeHead(429).end();
		const session = Array.from(this.#calls.values()).find(
			(s) => req.headers.authorization === "Bearer " + s.receipt,
		);
		if (!session) {
			this.#misses++;
			return res.writeHead(403).end();
		}
		const target = session.target;
		const hold = target?.ledger.get(target.id);
		const publicKey = target?.ledger.publicKey;
		res.setHeader("Content-Type", "application/json");
		if (req.url === "/demo/evidence") {
			if (!hold?.packet) return res.writeHead(409).end();
			res.setHeader(
				"Content-Disposition",
				'attachment; filename="decision.json"',
			);
			return res.end(JSON.stringify({ ...hold.packet, publicKey }));
		}
		return res.end(
			JSON.stringify({
				status: hold?.status ?? session.phase,
				cents: hold?.charge.cents,
				settlement: hold?.settlement,
				publicKey,
			}),
		);
	}
}
