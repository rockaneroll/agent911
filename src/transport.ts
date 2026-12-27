import type { Scene, Packet, Hold } from "./ledger.ts";

export type Readout = {
	state: Pick<Hold, "status" | "settlement"> & {
		publicKey: string;
		cents: number;
	};
	packet: Packet & { publicKey: string };
};
interface Connection {
	send(data: string): void;
	close(): void;
}
export type Connect = (
	scene: Scene | "hotline",
	receive: (data: string) => void,
	disconnected: (reason?: string) => void,
) => Connection;

export const connect: Connect = (scene, receive, disconnected) => {
	const ws = new WebSocket(`ws://${location.host}/relay?scene=${scene}`);
	ws.onopen = () => ws.send(JSON.stringify({ type: "setup" }));
	ws.onclose = () => disconnected();
	ws.onmessage = (event) => receive(event.data);
	return {
		send(data) {
			if (ws.readyState === WebSocket.OPEN) ws.send(data);
			else ws.close();
		},
		close() {
			ws.close();
		},
	};
};

export async function readReceipt(
	code: string,
	signal: AbortSignal,
): Promise<Readout> {
	const request = {
		headers: { Authorization: "Bearer " + code },
		signal,
		redirect: "error" as const,
	};
	const status = await fetch("/demo/status", request);
	if (!status.ok) throw Error();
	const state = await status.json();
	const response = await fetch("/demo/evidence", request);
	if (!response.ok) throw Error();
	return { state, packet: await response.json() };
}
