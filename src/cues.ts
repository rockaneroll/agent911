export const clean = (text: string) =>
	text
		.toLowerCase()
		.replace(/[’']/g, "")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();

// Consume complete leading phrases, preserving quotes and punctuation in the request.
const listener =
	/^(?:okay|ok|yeah|yep|yes|right|sure|i see|got it|i understand|uh ?huh|m+ ?h+m+|h+m+|um+|uh+)(?:[\s,.!…?:;]+|$)/i;
const thinking =
	/^(?:let me think(?: about (?:it|that|this))?|(?:im|i['’]m|i am) (?:still )?thinking|hold on|wait|give me (?:a|one) (?:sec|second|minute|moment))(?:[\s,.!…?:;]+|$)/i;
function split(text: string) {
	let rest = text
		.replace(/\p{Dash_Punctuation}/gu, " ")
		.replace(/\s+/g, " ")
		.trim();
	let paused = false;
	while (rest) {
		const ack = listener.exec(rest);
		const prefix = ack ?? thinking.exec(rest);
		if (!prefix) break;
		if (!ack) paused = true;
		rest = rest.slice(prefix[0].length);
	}
	return { rest, paused };
}
export function request(text: string) {
	return split(text).rest;
}
export function cue(text: string) {
	const words = clean(text);
	const parts = split(text);
	const rest = clean(parts.rest).replace(/^please | please$/g, "");
	if (
		/^(?:dont|do not) (?:freeze|block|stop|cancel|revoke)(?: (?:it|this|that|(?:the|this|that|my) (?:payment|charge|transaction|booking)))?$/.test(
			rest,
		)
	)
		return "keep_held";
	if (words && !rest) return parts.paused ? "pause" : "acknowledge";
	if (parts.paused && /^(?:about|whether|for|while)\b/.test(rest))
		return "pause";
	if (
		/^(?:go on|continue|keep going|resume(?: speaking)?|what were you saying|pick up where you left off)$/.test(
			rest,
		)
	)
		return "resume";
	if (
		/^(?:let me think(?: about (?:it|that|this))?|(?:im|i am) (?:still )?thinking|i need (?:some time|a (?:second|minute|moment))|(?:wait |hold on )?(?:just |give me )?(?:a|one) (?:sec|second|minute|moment)|wait|hold on|pause|be quiet|quiet|shush)$/.test(
			rest,
		)
	)
		return "pause";
}
