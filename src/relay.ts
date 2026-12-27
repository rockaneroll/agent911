import type { Hotline } from "./inbound.ts";
import { voiceBrain, type VoiceBrain } from "./brain.ts";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import {
	createServer,
	type IncomingMessage,
	type RequestListener,
} from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { conversation, type Menu, type Target } from "./conversation.ts";

export interface Live {
	token: string;
	account: string;
	wss: string;
	callSid: () => string | undefined;
	hotline?: Hotline;
}
interface Options {
	brain?: VoiceBrain;
	live?: Live;
	resolve: (scene: string) => Target | Menu | undefined;
	page?: RequestListener;
}
function valid(
	req: IncomingMessage,
	live: Live,
	url: string,
	body = new URLSearchParams(),
) {
	const provided = Buffer.from(String(req.headers["x-twilio-signature"] ?? ""));
	body.sort();
	let message = url;
	for (const [key, value] of body) message += key + value;
	const expected = Buffer.from(
		createHmac("sha1", live.token).update(message).digest("base64"),
	);
	return (
		provided.length === expected.length && timingSafeEqual(provided, expected)
	);
}
function twiml(wss: string, grant: string, receipt?: string) {
	const parameter = receipt
		? `<Parameter name="receipt" value="${receipt}"/>`
		: "";
	return `<Response><Connect><ConversationRelay url="${wss}" language="en-US" ttsProvider="Google" voice="en-US-Chirp3-HD-Aoede" turnDetection="true" interruptible="any" preemptible="true" dtmfDetection="true" reportInputDuringAgentSpeech="any"><Parameter name="grant" value="${grant}"/>${parameter}</ConversationRelay></Connect></Response>`;
}
// A single-call listener has no trusted proxy headers or client identities.
function budget() {
	let start = Date.now();
	let requests = 0;
	return () => {
		if (Date.now() - start >= 60000) {
			start = Date.now();
			requests = 0;
		}
		return ++requests <= 12;
	};
}
export function createRelay({ live, resolve, page, brain }: Options) {
	const wss = live?.wss ?? "wss://simulation.invalid/relay";
	const https = wss.replace(/^wss:/, "https:");
	let grant: string | undefined;
	const webhookBudget = budget();
	const socketBudget = budget();
	const server = createServer(async (req, res) => {
		if (req.method === "GET" && req.url === "/healthz")
			return res
				.writeHead(200, {
					"Content-Type": "text/plain",
					"Cache-Control": "no-store",
				})
				.end("ok");
		if (req.method !== "POST" || req.url !== "/voice") {
			if (live?.hotline) return live.hotline.read(req, res);
			if (page && !live) return page(req, res);
			return res.writeHead(404).end();
		}
		if (live && !webhookBudget())
			return res.writeHead(429, { "Retry-After": "60" }).end();
		try {
			let raw = "";
			req.setEncoding("utf8");
			for await (const part of req) {
				raw += part;
				if (raw.length > 16384) return res.writeHead(413).end();
			}
			const body = new URLSearchParams(raw);
			if (
				live &&
				(!req.headers["content-type"]?.startsWith(
					"application/x-www-form-urlencoded",
				) ||
					new Set(body.keys()).size !== body.size ||
					!valid(req, live, new URL("/voice", https).href, body) ||
					body.get("AccountSid") !== live.account)
			)
				return res.writeHead(403).end();
			let reply: string;
			if (live?.hotline) {
				const session = live.hotline.reserve(body);
				if (typeof session === "number") return res.writeHead(session).end();
				reply = twiml(wss, session.grant, session.receipt);
			} else {
				if (live && (!live.callSid() || body.get("CallSid") !== live.callSid()))
					return res.writeHead(403).end();
				grant ??= randomUUID();
				reply = twiml(wss, grant);
			}
			res
				.writeHead(200, {
					"Content-Type": "application/xml",
					"Cache-Control": "no-store",
				})
				.end(reply);
		} catch {
			res.writeHead(400).end();
		}
	});
	server.requestTimeout = 10000;
	server.headersTimeout = 5000;
	const sockets = new WebSocketServer({ noServer: true, maxPayload: 16384 });
	server.on("upgrade", (req, socket, head) => {
		if (live && !socketBudget())
			return socket.end(
				"HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n",
			);
		const url = URL.parse(req.url ?? "/", "http://simulation.invalid");
		const deny = () =>
			socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
		if (
			url?.pathname !== "/relay" ||
			(live &&
				(req.url !== "/relay" ||
					(!valid(req, live, wss) && !valid(req, live, https))))
		)
			return deny();
		if (
			!live &&
			req.headers.origin &&
			req.headers.origin !== `http://${req.headers.host}`
		)
			return deny();
		sockets.handleUpgrade(req, socket, head, (ws) => {
			const session = conversation(
				(frame) => {
					if (live?.hotline) return live.hotline.bind(frame);
					if (live) {
						if (
							!grant ||
							frame.callSid !== live.callSid() ||
							frame.customParameters?.grant !== grant
						)
							return;
						grant = undefined;
					}
					return resolve(live ? "" : (url.searchParams.get("scene") ?? "card"));
				},
				!live,
				brain ?? voiceBrain(),
				(frame) => {
					if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
				},
				() => ws.close(),
			);
			ws.on("message", (raw, binary) => {
				if (binary) return session.stop();
				try {
					void session.receive(JSON.parse(raw.toString())).catch(session.stop);
				} catch {
					void session.stop();
				}
			});
			ws.on("close", session.stop);
			ws.on("error", session.stop);
		});
	});
	return server;
}
