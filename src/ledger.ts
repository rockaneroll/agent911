import {
	createHash,
	generateKeyPairSync,
	sign,
	timingSafeEqual,
	verify,
	type KeyObject,
} from "node:crypto";

export type Scene = "card" | "renewal" | "agent";
type Mandate = { id: string; agent: string; limit: number; signature: string };
export interface Charge {
	scene: Scene;
	merchant: string;
	cents: number;
	history: string;
	card?: string;
	unusual?: boolean;
	afterTrial?: boolean;
	mandate?: Mandate;
}
type Decision =
	| "APPROVED_VOICE_MANDATE"
	| "REVOKED_CIRCUIT_BREAKER"
	| "EXPIRED_FAIL_CLOSED";
interface Evidence {
	id: string;
	charge: Charge;
	action: Decision;
	at: number;
	digest: string;
	summary: string;
	reason: string;
}
export type Packet = { data: Evidence; signature: string };
export interface Hold {
	id: string;
	charge: Charge;
	status: "PENDING_HOLD" | "CALLING" | Decision;
	settlement: "HELD" | "RELEASED" | "ROLLED_BACK";
	deadline: number;
	attempts: number;
	transcript: string[];
	packet?: Packet;
}
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));
const hash = (value: string | Buffer) =>
	createHash("sha256").update(value).digest();
const signature = (key: KeyObject, value: unknown) =>
	sign(null, bytes(value), key).toString("base64");

export function verifyPacket(packet: Packet, publicKey: string) {
	try {
		const raw = Buffer.from(packet.signature, "base64");
		return (
			raw.toString("base64") === packet.signature &&
			verify(null, bytes(packet.data), publicKey, raw)
		);
	} catch {
		return false;
	}
}
export function dollars(cents: number) {
	return new Intl.NumberFormat("en-US", {
		style: "currency",
		currency: "USD",
	}).format(cents / 100);
}

function letters(text: string) {
	return text
		.normalize("NFKC")
		.toLowerCase()
		.replace(/[^a-z]/g, "");
}

export function phraseGuard(phrase: string) {
	const words = phrase.split(/\s+/).map(letters).filter(Boolean);
	const pairs = words.slice(1).map((word, i) => words[i] + word);
	return (text: string) => {
		const value = letters(text);
		return (
			text
				.normalize("NFKC")
				.toLowerCase()
				.split(/[^a-z]+/)
				.some((word) => words.includes(word)) ||
			pairs.some((pair) => value.includes(pair))
		);
	};
}

export class Ledger {
	readonly #keys = generateKeyPairSync("ed25519");
	readonly publicKey = this.#keys.publicKey
		.export({ type: "spki", format: "pem" })
		.toString();
	readonly #holds = new Map<string, Hold>();
	readonly #events = new Map<string, Set<string>>();
	readonly #merchants = new Set<string>();
	readonly #cards = new Set<string>();
	readonly #revoked = new Set<string>();
	readonly #pass: Buffer;
	readonly containsPassphrase: (text: string) => boolean;
	readonly #clock: () => number;
	readonly #sign: (key: KeyObject, value: Evidence) => string;

	constructor(passphrase: string, clock = Date.now, signer = signature) {
		if (!passphrase.trim()) throw Error("Missing passphrase");
		this.#clock = clock;
		this.#pass = hash(passphrase);
		this.containsPassphrase = phraseGuard(passphrase);
		this.#sign = signer;
	}
	example(scene: Scene): Charge {
		switch (scene) {
			case "card":
				return {
					scene,
					cents: 42000,
					merchant: "Atlas Supply",
					card: "4821",
					unusual: true,
					history:
						"First purchase here. Your usual card purchases are under $80.",
				};
			case "renewal":
				return {
					scene,
					cents: 19900,
					merchant: "Nimbus Studio",
					afterTrial: true,
					history:
						"One free 14-day trial. No previous paid invoices. Annual renewal starts today.",
				};
			case "agent": {
				const details = { id: "AP2-7092", agent: "Voyager", limit: 25000 };
				return {
					scene,
					cents: 85000,
					merchant: "Meridian Air",
					history:
						"No prior bookings. Untrusted checkout instructions changed the fare.",
					mandate: {
						...details,
						signature: signature(this.#keys.privateKey, details),
					},
				};
			}
		}
	}
	blocked(merchant: string) {
		return this.#merchants.has(merchant);
	}
	revoked(id: string) {
		return this.#revoked.has(id);
	}
	#denied(c: Charge) {
		return (
			this.blocked(c.merchant) ||
			(c.card && this.#cards.has(c.card)) ||
			(c.mandate && this.revoked(c.mandate.id))
		);
	}
	intercept(id: string, charge: Charge) {
		const c = structuredClone(charge);
		if (
			!id.trim() ||
			!c.merchant.trim() ||
			!Number.isSafeInteger(c.cents) ||
			c.cents <= 0
		)
			throw Error("Invalid transaction");
		const existing = this.#holds.get(id);
		if (existing) {
			if (!bytes(existing.charge).equals(bytes(c)))
				throw Error("Conflicting transaction identifier");
			return this.get(id);
		}
		if (this.#denied(c)) throw Error("Payment instrument blocked");
		const m = c.mandate;
		if (c.scene === "agent") {
			if (
				!m ||
				!verify(
					null,
					bytes({ id: m.id, agent: m.agent, limit: m.limit }),
					this.#keys.publicKey,
					Buffer.from(m.signature, "base64"),
				)
			)
				throw Error("Invalid mandate");
			if (c.cents <= m.limit) throw Error("Within mandate");
		} else if (
			!(
				(c.scene === "card" && c.unusual && c.card) ||
				(c.scene === "renewal" && c.afterTrial)
			)
		)
			throw Error("No risk signal");
		this.#holds.set(id, {
			id,
			charge: c,
			status: "PENDING_HOLD",
			settlement: "HELD",
			deadline: this.#clock() + 120000,
			attempts: 0,
			transcript: [],
		});
		this.#events.set(id, new Set());
		return this.get(id);
	}
	#current(id: string) {
		const item = this.#holds.get(id);
		if (!item) throw Error("Unknown hold");
		if (
			item.settlement === "HELD" &&
			(this.#clock() >= item.deadline || this.#denied(item.charge))
		)
			this.#finish(item, "EXPIRED_FAIL_CLOSED", "Expired or blocked");
		return item;
	}
	get(id: string) {
		return structuredClone(this.#current(id));
	}
	pending() {
		return Array.from(this.#holds.keys(), (id) => this.get(id)).filter(
			(item) => item.settlement === "HELD",
		);
	}
	call(id: string) {
		const item = this.#current(id);
		if (item.status === "PENDING_HOLD") item.status = "CALLING";
		return this.get(id);
	}
	record(id: string, redactedTurn: string) {
		const item = this.#current(id);
		if (item.status === "CALLING") item.transcript.push(redactedTurn);
	}
	expire(id: string, reason = "Call ended") {
		return this.#finish(this.#current(id), "EXPIRED_FAIL_CLOSED", reason);
	}
	freeze(id: string) {
		return this.#finish(
			this.#current(id),
			"REVOKED_CIRCUIT_BREAKER",
			"Owner requested a freeze",
		);
	}
	matchesPassphrase(text: string) {
		return timingSafeEqual(hash(text), this.#pass);
	}
	async approve(id: string, passphrase: string, event: string) {
		const item = this.#current(id);
		if (item.settlement !== "HELD") return this.get(id);
		if (item.status !== "CALLING" || !event)
			throw Error("Active call and event required");
		const seen = this.#events.get(id);
		if (!seen || seen.has(event)) return this.get(id);
		if (!this.matchesPassphrase(passphrase)) {
			if (item.attempts === 1)
				return this.#finish(
					item,
					"EXPIRED_FAIL_CLOSED",
					"Two failed attempts",
					2,
				);
			item.attempts++;
			seen.add(event);
			return this.get(id);
		}
		const at = this.#clock();
		const action = "APPROVED_VOICE_MANDATE";
		const turns = item.transcript.length;
		const digest = await crypto.subtle.digest(
			"SHA-256",
			bytes([item.transcript, at, action]),
		);
		// A competing freeze or timeout takes priority over authorization.
		const latest = this.#current(id);
		if (latest.transcript.length !== turns)
			return this.expire(id, "Conversation changed during approval");
		return this.#finish(
			latest,
			action,
			"Passphrase verified",
			latest.attempts,
			at,
			Buffer.from(digest).toString("hex"),
		);
	}
	#finish(
		item: Hold,
		action: Decision,
		reason: string,
		attempts = item.attempts,
		at = this.#clock(),
		digest = hash(bytes([item.transcript, at, action])).toString("hex"),
	) {
		if (item.settlement !== "HELD") return structuredClone(item);
		const c = item.charge;
		const approved = action === "APPROVED_VOICE_MANDATE";
		const effect = c.mandate
			? `AP2 / x402 mandate ${c.mandate.id} revoked`
			: c.card
				? `Card ending ${c.card} blocked`
				: "Renewal cancellation recorded";
		const summary = `${c.merchant} · ${dollars(c.cents)}. ${approved ? "Voice-Signed Mandate issued." : effect + ". Merchant blocked. Pending settlement rolled back."}`;
		const data = {
			id: item.id,
			charge: c,
			action,
			at,
			digest,
			summary,
			reason,
		};
		const packet = { data, signature: this.#sign(this.#keys.privateKey, data) };
		if (!verifyPacket(packet, this.publicKey))
			throw Error("Evidence signing failed");
		// Commit only after all fallible work has succeeded.
		if (!approved) {
			this.#merchants.add(c.merchant);
			if (c.card) this.#cards.add(c.card);
			if (c.mandate) this.#revoked.add(c.mandate.id);
		}
		item.status = action;
		item.attempts = attempts;
		item.settlement = approved ? "RELEASED" : "ROLLED_BACK";
		item.packet = packet;
		return structuredClone(item);
	}
}
