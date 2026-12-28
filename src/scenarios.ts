import type { Charge, Scene, Packet } from "./ledger.ts";
import type { Input } from "./conversation.ts";
export function choose(frame: Input): Scene | undefined {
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

export function dollars(cents: number) {
	return new Intl.NumberFormat("en-US", {
		style: "currency",
		currency: "USD",
	}).format(cents / 100);
}

export function example(
	scene: Scene,
	sign: (details: object) => string,
): Charge {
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
					signature: sign(details),
				},
			};
		}
	}
}
export function describe(c: Charge, approved: boolean) {
	const effect = c.mandate
		? `AP2 / x402 mandate ${c.mandate.id} revoked`
		: c.card
			? `Card ending ${c.card} blocked`
			: "Renewal cancellation recorded";
	return `${c.merchant} · ${dollars(c.cents)}. ${approved ? "Voice-Signed Mandate issued." : effect + ". Merchant blocked. Pending settlement rolled back."}`;
}

// Keep spoken numbers compact while retaining every cent in a fractional amount.
export function amount(cents: number) {
	return dollars(cents).replace(/\.00$/, "");
}
export function alertLines(c: Charge) {
	const price = amount(c.cents);
	const article = /^\$(?:8(?:\d\d)?|11|18)(?:[,.]|$)/.test(price) ? "an" : "a";
	const hold = `I've put ${article} ${price} payment to ${c.merchant} on hold.`;
	const risk = c.mandate
		? `${c.mandate.agent} tried to book a flight. Its limit is ${amount(c.mandate.limit)}.`
		: c.afterTrial
			? "Your free trial is over. This is the annual renewal."
			: c.unusual
				? "It's a new merchant, and this is more than you usually spend."
				: c.history;
	return { hold, risk };
}
export function decisionLine({ action, charge: c }: Packet["data"]) {
	if (action === "APPROVED_VOICE_MANDATE")
		return `You've approved the ${amount(c.cents)} payment to ${c.merchant}.`;
	if (action === "EXPIRED_FAIL_CLOSED")
		return "I couldn't verify this payment. It's blocked.";
	if (c.mandate)
		return `It's blocked. I've revoked ${c.mandate.agent}'s authorization. The payment won't go through.`;
	return c.card
		? "I've blocked the card and the merchant. This payment won't go through."
		: "I've blocked the renewal and recorded the cancellation.";
}
