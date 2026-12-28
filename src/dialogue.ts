import type { Charge } from "./ledger.ts";
import { amount as dollars } from "./scenarios.ts";
import { clean, cue, request } from "./cues.ts";
export { clean } from "./cues.ts";

const playback =
	/\b(?:stop|pause|cancel|mute|quit) (?:the |your |this |that )?(?:talking|speaking|reading|for (?:a |one )?(?:second|moment|minute|now)|and listen|and wait|explaining|saying|voice|sound|noise|audio|playback|speech|warning|alert|explanation|narration|readout|message|announcement|recording)\b/;
const stopInquiry =
	/^(?:please )?stop (?:please )?(?:(?:who|which|why|where|what|how|when)s?|tell me|i have a question)\b/;
const withdrawal =
	/\b(?:cancel (?:the |my |this |that )?(?:approval|verification)|go back|back out|never mind|dont approve|do not approve)\b/;
function withdrawOnly(words: string) {
	return (
		withdrawal.test(words) &&
		!words
			.replace(withdrawal, "")
			.replace(/\b(?:please|now)\b/g, "")
			.trim()
	);
}

// Only unquoted instructions can trigger an action. Keep contractions intact.
function unquoted(text: string) {
	return text.replace(
		/"[^"]*(?:"|$)|“[^”]*(?:”|$)|‘[^’]*(?:’|$)|(?<!\w)'[^']*(?:'|$)/g,
		(quote) => (/[.!?]["”’']$/.test(quote) ? ". " : " "),
	);
}
export function intent(text: string) {
	text = unquoted(text);
	const words = clean(text);
	if (
		/^(?:please |i want to |i )?approve(?: (?:this|it|this charge|this payment|payment))?(?: please)?$/.test(
			words,
		)
	)
		return "request_approval";
	const clauses = text
		.replace(
			/^(i (?:don['’]?t recogni[sz]e|didn['’]?t (?:make|authori[sz]e)) (?:it|this|that)(?: (?:charge|purchase|payment|booking|transaction))?) (?:and |so |please )(?=(?:please )?(?:freeze|revoke|stop|block|cancel)\b)/i,
			"$1, ",
		)
		.split(/[.,?!;]+/)
		.flatMap((clause) => {
			const part = clean(clause);
			if (!playback.test(part)) {
				const ordered = part.split(/ (?:and )?then /);
				return withdrawOnly(ordered[0]) ? ordered : [part];
			}
			// A refusal to approve applies to approval alone. Check the remaining
			// words for a separate freeze request, including its own negation.
			const remaining = part
				.replace(withdrawal, " ")
				.replace(/ +/g, " ")
				.trim();
			if (
				/\b(not|dont|never|if|said|say|explain|how|whats?|why|should|about|meaning|means)\b/.test(
					remaining,
				) ||
				/["“‘]|(?:^|\s)'/.test(clause)
			)
				return [part];
			// Split coordinated commands first. A reader can also quote a command.
			return remaining
				.split(
					/ (?:and (?:then )?|then )(?=(?:please )?(?:freeze|block|revoke|stop|cancel|pause|mute|quit|kill|trip|trigger)\b)/,
				)
				.flatMap((piece) =>
					/\b(?:saying|aloud)\b/.test(piece)
						? [piece]
						: piece.split(playback).map((fragment) => fragment.trim()),
				);
		});
	for (const command of clauses) {
		if (
			stopInquiry.test(command) ||
			(/^(?:please )?stop$/.test(command) && stopInquiry.test(words))
		)
			continue;
		if (playback.test(command) || withdrawOnly(command)) continue;
		if (
			/\b(?:not|dont|never|shouldnt|cannot|didnt|wouldnt|said|say|meaning|means|explain|about|if)\b/.test(
				command,
			)
		)
			continue;
		if (
			/^(?:why|what|can i|could i|should|how|when|tell me|does|is|did|where|would i)\b/.test(
				command,
			)
		)
			continue;
		if (
			/^(?:(?:no way|no|please|quick|wait|now|immediately|right now|can you|could you|would you|i want to|i need you to|i want you to|go ahead and|just) )*(?:freeze|block|stop|revoke|cancel|kill|trip the breaker|trigger the reverse circuit breaker)\b/.test(
				command,
			) ||
			/^(?:(?:this is|that is|thats|its) )?fraud\b/.test(command)
		)
			return "freeze_now";
	}
	return "answer_context";
}

function facts(c: Charge) {
	const m = c.mandate;
	return {
		merchant: `The merchant is ${c.merchant}.`,
		amount: `The held amount is ${dollars(c.cents)}.`,
		history: c.history,
		mandate: m
			? `${m.agent} used AP2 / x402 mandate ${m.id} with a ${dollars(m.limit)} limit.`
			: c.card
				? `This is the card ending in ${c.card}.`
				: "This is an annual renewal after a free trial.",
		risk: m
			? `The booking exceeds the authorized limit by ${dollars(c.cents - m.limit)}. Checkout instructions changed the fare.`
			: c.card
				? "This is a new merchant and the charge is outside your usual range."
				: "A free trial is converting to an annual charge.",
		consent: m
			? "The authorization covers only " +
				dollars(m.limit) +
				". This charge exceeds it."
			: "This hold has no voice approval. " + c.history,
		timeout:
			"If the call ends or the hold expires, the merchant is blocked and the payment rolls back.",
		help: "Say freeze or press 1 to block. To authorize this charge, say approve and then verify your passphrase.",
	};
}
export type Topic = keyof ReturnType<typeof facts>;
const topics: Record<Topic, RegExp> = {
	merchant:
		/\b(merchant|store|shop|vendor|recipient|where|who gets|who is charging|who charged|whos billing|who billed|who took|who is billing|whos getting my money|who gets paid|whos charging|company|payee)\b/,
	amount: /\b(amount|how much|price|total|cost|dollars)\b/,
	history:
		/\b(history|before|previous|prior|last|often|first time|trial|when|billed|recurring)\b/,
	mandate:
		/\b(agent|mandate|ceiling|limit|spending cap|budget|card|who did this|who triggered|account|instrument|ap2|x402)\b/,
	risk: /\b(over|why|risk|scam|fraud|legit|legitimate|anomaly|suspicious|exceed|safe|unusual|injection|difference)\b/,
	consent:
		/\b(agree|agreed|authorized|authorize|consent|did i approve|permission)\b/,
	timeout:
		/\b(do nothing|ignore (it|this)|no action|hang up|time out|expires?|dont respond|dont answer|miss the call)\b/,
	help: /\b(options|help|what can i do|how do i|what should|how can i|explain how)\b/,
};
// Only complete, single-purpose questions bypass the provider.
const directQuestion =
	/^(?:please )?(?:how much(?: is (?:it|this|the (?:payment|charge))| did they try to take)?|who charged me|who gets paid|(?:whos|who is) (?:the merchant|charging me|billing me|getting my money)|which merchant|how far over(?: the limit)?|(?:whats|what is) the (?:spending cap|limit|amount|total|merchant)|what happens if i do nothing|have i (?:used them|paid here) before|billing history|why flagged|which card)(?: please)?$/;
const unfamiliar =
	/\b(?:i dont recogni[sz]e|i didnt (?:make|place|authori[sz]e)|wasnt me|isnt mine|not my (?:purchase|payment|booking|charge))\b/;

// Keep playback controls and every verification turn on the local path.
export function routeTurn(text: string, confirming: boolean) {
	const control = cue(text);
	if (control) return control;
	const plain = unquoted(text);
	const quoted = plain !== text;
	text = request(plain);
	const words = clean(text);
	const action = intent(text);
	if (action !== "answer_context") return action;
	if (withdrawOnly(words)) return "withdraw";
	if (
		quoted ||
		/^(?:let me think|i(?:m| am) (?:still )?thinking)\b/.test(words)
	)
		return "pause";
	if (playback.test(words) && withdrawal.test(words)) return "withdraw_paused";
	const asks =
		directQuestion.test(words) ||
		/\b(?:(?:who|what|why|where|when|which|how)s?|tell me|explain|remind me|repeat|show me|did i|have i|is it|is this|was this|can i|could i|(?:can|could|would|will) you (?:please )?(?:tell|confirm|check|repeat|explain|remind|show|clarify|give|say|read)|may i)\b/.test(
			words,
		);
	if (playback.test(words) || stopInquiry.test(words))
		return asks ? "local_answer" : "pause";
	if (!words) return "pause";
	if (confirming) {
		if (
			asks ||
			(/\?$/.test(text) &&
				Object.values(topics).some((pattern) => pattern.test(words))) ||
			/^(?:merchant|amount|billing history|risk|help|limit|repeat that|more details)(?: please)?$/.test(
				words,
			)
		)
			return "local_answer";
		return "passphrase";
	}
	return action;
}

export function localAnswer(text: string, c: Charge, previous?: Topic) {
	const words = clean(text);
	const context = facts(c);
	const selected = (Object.keys(topics) as Topic[]).filter((k) =>
		topics[k].test(words),
	);
	if (unfamiliar.test(words)) {
		for (const topic of ["merchant", "amount", "help"] as const)
			if (!selected.includes(topic)) selected.push(topic);
	}
	if (!selected.length)
		selected.push(
			previous ?? "merchant",
			previous === "risk" ? "amount" : "risk",
		);
	const m = c.mandate;
	// Keep protocol details available to the ledger and explicit mandate questions.
	const technical = /\b(?:mandate|ap2|x402|identifier|id)\b/.test(words);
	const spoken = { ...context };
	let direct = directQuestion.test(words) || unfamiliar.test(words);
	if (m && !technical) {
		spoken.mandate = `${m.agent}. Its limit is ${dollars(m.limit)}.`;
		const compare = /\bhow (?:far|much)\b.*\bover\b/.test(words);
		const cap =
			/\bhow much (?:is|was) (?:(?:my|the|its|that) )?(?:limit|spending cap|budget|ceiling)\b/.test(
				words,
			);
		const other = selected.some(
			(k) => k !== "mandate" && k !== "amount" && k !== "risk",
		);
		if (
			!other &&
			(compare || cap) &&
			!/\b(?:and|also|why|total|amount|payment|charge)\b/.test(words)
		) {
			selected.length = 0;
			selected.push(compare ? "risk" : "mandate");
			direct = true;
			if (compare) {
				const difference = c.cents - m.limit;
				spoken.risk =
					difference > 0
						? `That's ${dollars(difference)} over the limit.`
						: "It's within the limit.";
			}
		}
	}
	const topic = selected[0];
	const fallback = selected.map((k) => spoken[k]).join(" ");

	return {
		words,
		context,
		selected,
		topic,
		fallback,
		direct,
	};
}
