import type { Hold } from "./ledger.ts";

export async function verify(
	hold: Pick<Hold, "id" | "status" | "packet">,
	publicKey: string,
) {
	const packet = hold.packet;
	if (!packet) return false;
	const decode = (value: string) =>
		Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
	const der = publicKey.replace(/-----[^-]+-----|\s/g, "");
	const key = await crypto.subtle.importKey(
		"spki",
		decode(der),
		"Ed25519",
		false,
		["verify"],
	);
	return (
		packet.data.id === hold.id &&
		packet.data.action === hold.status &&
		crypto.subtle.verify(
			"Ed25519",
			key,
			decode(packet.signature),
			new TextEncoder().encode(JSON.stringify(packet.data)),
		)
	);
}
