import type { Charge, Scene } from "./ledger.ts";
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
