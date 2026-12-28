// Match the complete script. Dynamic amounts and changed facts always use device speech.
const booking =
	"Hi, this is Agent911, your automated security assistant. I've put an $850 payment to Meridian Air on hold. Voyager tried to book a flight. Its limit is $250. You can say freeze, or press 1.";

export function playback(
	active: (speaking: boolean) => void,
	notice: (message: string) => void,
	meter: (values?: Uint8Array) => void,
) {
	const audio = document.querySelector<HTMLAudioElement>("#recorded");
	const sample = document.querySelector<HTMLButtonElement>("#audition");
	const transcript = document.querySelector<HTMLElement>("#transcript");
	const captions = audio?.textTracks[0];
	let standby: string | undefined;
	if (captions)
		captions.oncuechange = () => {
			const cue = captions.activeCues?.[0] as VTTCue | undefined;
			if (standby !== undefined && transcript && cue)
				transcript.textContent = cue.text;
		};
	let context: AudioContext | undefined;
	let analyser: AnalyserNode | undefined;
	let revision = 0;
	let delay: number | undefined;
	let animation = 0;
	function label(preview: boolean) {
		if (!sample) return;
		const name = preview ? "Stop preview" : "Preview voice";
		sample.setAttribute("aria-label", name);
		sample.setAttribute("aria-pressed", String(preview));
		const span = sample.querySelector("span");
		if (span) span.textContent = name;
	}
	function stop() {
		revision++;
		if (standby !== undefined && transcript) transcript.textContent = standby;
		standby = undefined;
		clearTimeout(delay);
		cancelAnimationFrame(animation);
		if (audio) {
			audio.onplaying = audio.onerror = audio.onended = null;
			audio.pause();
			if (audio.currentTime) audio.currentTime = 0;
		}
		window.speechSynthesis?.cancel();
		meter();
		label(false);
		active(false);
	}
	function device(text: string, turn: number) {
		const voices =
			window.speechSynthesis
				?.getVoices()
				.filter((v) => v.localService && /^en(?:-|$)/i.test(v.lang)) ?? [];
		const score = (v: SpeechSynthesisVoice) =>
			Number(/^en-US$/i.test(v.lang)) * 4 +
			Number(/Enhanced|Premium|Natural/i.test(v.name)) * 2 +
			Number(/Ava|Samantha|Allison|Zira|Aria/i.test(v.name));
		const voice = voices.sort((a, b) => score(b) - score(a))[0];
		if (!voice || typeof SpeechSynthesisUtterance === "undefined") {
			active(false);
			notice("No local English voice found. Follow the transcript instead.");
			return;
		}
		const lines = text.trim().split(/(?<=[.!?])\s+/);
		function next() {
			const line = lines.shift();
			if (!line || turn !== revision) return;
			const speech = new SpeechSynthesisUtterance(
				line.replaceAll("Agent911", "Agent nine one one"),
			);
			speech.voice = voice;
			speech.lang = voice.lang;
			speech.onstart = () => {
				if (turn === revision) active(true);
			};
			speech.onend = () => {
				if (turn !== revision) return;
				active(false);
				if (lines.length)
					delay = window.setTimeout(next, /\$\d/.test(line) ? 300 : 190);
			};
			const fail = () => {
				if (turn !== revision) return;
				stop();
				notice("Playback unavailable. Follow the transcript instead.");
			};
			speech.onerror = fail;
			try {
				window.speechSynthesis.speak(speech);
			} catch {
				fail();
			}
		}
		next();
	}
	function play(text: string, preview = false) {
		stop();
		const turn = revision;
		if (!audio || text.trim() !== booking) return device(text, turn);
		label(preview);
		if (preview && transcript) {
			standby = transcript.textContent;
			transcript.textContent = booking;
			if (captions) captions.mode = "hidden";
		}
		const failed = () => {
			if (turn !== revision) return;
			stop();
			if (preview) notice("The voice sample is unavailable.");
			else device(text, revision);
		};
		audio.onerror = failed;
		audio.onended = () => {
			if (turn === revision) stop();
		};
		audio.onplaying = () => {
			if (turn !== revision) return;
			active(true);
			if (!analyser || matchMedia("(prefers-reduced-motion: reduce)").matches)
				return;
			const data = new Uint8Array(analyser.fftSize);
			const draw = () => {
				if (!analyser || turn !== revision) return;
				analyser.getByteTimeDomainData(data);
				meter(data);
				animation = requestAnimationFrame(draw);
			};
			draw();
		};
		try {
			if (!context && typeof AudioContext !== "undefined") {
				context = new AudioContext();
				analyser = context.createAnalyser();
				analyser.fftSize = 1024;
				context
					.createMediaElementSource(audio)
					.connect(analyser)
					.connect(context.destination);
			}
			if (context?.state === "suspended") void context.resume().catch(failed);
			void audio.play().catch(failed);
		} catch {
			failed();
		}
	}
	if (sample)
		sample.onclick = () => {
			if (sample.getAttribute("aria-pressed") === "true") stop();
			else {
				notice("");
				play(booking, true);
			}
		};
	return { play, stop };
}
