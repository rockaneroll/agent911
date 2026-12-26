import { voiceBrain } from "./brain.ts";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { Ledger } from "./ledger.ts";
import { createRelay } from "./relay.ts";

type Settings = Record<string, string | undefined>;
export function configure(env: Settings) {
	const {
		TWILIO_ACCOUNT_SID: account,
		TWILIO_AUTH_TOKEN: token,
		TWILIO_PHONE_NUMBER: from,
		OWNER_PHONE_NUMBER: to,
		PUBLIC_WSS_URL: wss,
		VOICE_PASSPHRASE: phrase,
	} = env;
	const port = env.PORT ?? "9111";
	const number = /^\+[1-9]\d{7,14}$/;
	const domain =
		/^wss:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\/relay$/;
	if (
		env.ALLOW_PAID_CALL !== "yes" ||
		!account ||
		!/^AC[\da-f]{32}$/i.test(account) ||
		!token ||
		!/^\w{32}$/.test(token) ||
		!from ||
		!number.test(from) ||
		!to ||
		!number.test(to) ||
		from === to ||
		!wss ||
		wss.length > 270 ||
		!domain.test(wss) ||
		!phrase ||
		phrase.length < 16 ||
		phrase.length > 128 ||
		!/^[a-z]+(?: [a-z]+){3,11}$/.test(phrase) ||
		/\b(?:freeze|block|revoke|cancel|stop|trigger|approve|kill|fraud|trip)\b/.test(
			phrase,
		) ||
		!/^[1-9]\d{0,4}$/.test(port) ||
		Number(port) > 65535
	)
		throw Error("Invalid live configuration or missing call authorization");
	return { account, token, from, to, wss, phrase, port: Number(port) };
}

// A single outbound call is explicitly tied to one pre-screened charge.
export function prepare(env: Settings, scene: string) {
	const { account, token, from, to, wss, phrase, port } = configure(env);
	if (scene !== "agent" && scene !== "card" && scene !== "renewal")
		throw Error("Choose card, renewal or agent");
	const ledger = new Ledger(phrase);
	const id = randomUUID();
	const hold = () => ledger.get(id);
	const charge = ledger.intercept(id, ledger.example(scene));
	let attempted = false;
	let sid: string | undefined;
	const server = createRelay({
		brain: voiceBrain(env),
		live: {
			token,
			wss,
			account,
			callSid: () => (hold().status === "PENDING_HOLD" ? sid : undefined),
		},
		resolve: () => ({ ledger, id }),
	});
	const timeout = setTimeout(
		() => {
			ledger.expire(id, "Verification timed out");
			server.close();
		},
		Math.max(0, charge.deadline - Date.now()),
	);
	timeout.unref();
	server.once("close", () => {
		clearTimeout(timeout);
		ledger.expire(id);
	});
	async function dial(send: typeof fetch) {
		if (attempted || !server.listening || hold().status !== "PENDING_HOLD")
			throw Error("Call unavailable");
		attempted = true;
		try {
			const response = await send(
				`https://api.twilio.com/2010-04-01/Accounts/${account}/Calls.json`,
				{
					method: "POST",
					redirect: "error",
					signal: AbortSignal.timeout(8000),
					headers: {
						Authorization:
							"Basic " + Buffer.from(`${account}:${token}`).toString("base64"),
					},
					body: new URLSearchParams({
						From: from,
						To: to,
						Url: new URL("/voice", wss.replace("wss:", "https:")).href,
						Method: "POST",
						Timeout: "20",
						TimeLimit: "120",
					}),
				},
			);
			if (!response.ok) throw Error();
			const result = await response.json();
			if (
				typeof result?.sid !== "string" ||
				!/^CA[0-9a-f]{32}$/i.test(result.sid)
			)
				throw Error();
			sid = result.sid;
		} catch {
			ledger.expire(id, "Outbound call failed");
			throw Error("Unable to place verification call");
		}
	}
	return { server, port, dial, hold, publicKey: ledger.publicKey };
}

async function run() {
	const session = prepare(process.env, process.argv[2]);
	const { server, port } = session;
	server.listen(port, "127.0.0.1");
	await once(server, "listening");
	try {
		await session.dial(fetch);
		const interval = setInterval(() => {
			if (session.hold().settlement === "HELD") return;
			clearInterval(interval);
			console.log(
				JSON.stringify({
					...session.hold().packet,
					publicKey: session.publicKey,
				}),
			);
			server.close();
		}, 250);
	} catch {
		server.close();
		throw Error("Outbound call failed. Settlement rolled back.");
	}
}
if (import.meta.main) {
	run().catch(() => {
		console.error(
			"Live call unavailable. Check configuration, authorization and relay availability.",
		);
		process.exitCode = 1;
	});
}
