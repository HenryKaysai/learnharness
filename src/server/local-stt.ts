/**
 * Local dictation (replaces the Deepgram stream when available): a warm
 * faster-whisper worker (scripts/stt-worker.py) run with the Python of the
 * Clips AI environment. Record-then-transcribe fits the existing dictation UX,
 * which already delivers the whole transcript once, at stop.
 *
 * LH_STT_PYTHON picks the interpreter (default ~/clipsai-env/bin/python). When
 * the interpreter or the worker script is missing the feature is simply
 * unavailable and dictation keeps using Deepgram.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const WORKER = () => path.join(process.cwd(), "scripts", "stt-worker.py");
const PYTHON = () => process.env.LH_STT_PYTHON || path.join(os.homedir(), "clipsai-env", "bin", "python");
const REQUEST_TIMEOUT_MS = 120_000;

export function localSttAvailable(): boolean {
	return fs.existsSync(PYTHON()) && fs.existsSync(WORKER());
}

/** CUDA libraries shipped as pip packages (what the Clips AI start.sh exports). */
function nvidiaLibs(python: string): string[] {
	const lib = path.join(path.dirname(path.dirname(python)), "lib");
	try {
		const site = fs.readdirSync(lib).find((n) => n.startsWith("python"));
		if (!site) return [];
		const root = path.join(lib, site, "site-packages", "nvidia");
		return fs.readdirSync(root).map((n) => path.join(root, n, "lib")).filter((p) => fs.existsSync(p));
	} catch {
		return [];
	}
}

interface Worker {
	child: ChildProcessWithoutNullStreams;
	ready: Promise<void>;
	pending: Map<string, { resolve: (text: string) => void; reject: (error: Error) => void }>;
	queue: Promise<unknown>;
}

// One worker per server process; dev reloads keep it through globalThis.
const holder = globalThis as unknown as { __lhSttWorker?: Worker | null };

function startWorker(): Worker {
	const python = PYTHON();
	const libs = nvidiaLibs(python);
	const env = { ...process.env, ...(libs.length ? { LD_LIBRARY_PATH: [...libs, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") } : {}) };
	const child = spawn(python, [WORKER()], { env, stdio: ["pipe", "pipe", "pipe"] });
	const pending: Worker["pending"] = new Map();
	let readyResolve!: () => void, readyReject!: (e: Error) => void;
	const ready = new Promise<void>((res, rej) => { readyResolve = res; readyReject = rej; });
	ready.catch(() => {});
	let buffer = "", stderr = "";
	child.stdout.on("data", (chunk: Buffer) => {
		buffer += chunk.toString("utf8");
		for (let nl = buffer.indexOf("\n"); nl >= 0; nl = buffer.indexOf("\n")) {
			const line = buffer.slice(0, nl); buffer = buffer.slice(nl + 1);
			let msg: { ready?: boolean; id?: string; text?: string; error?: string };
			try { msg = JSON.parse(line); } catch { continue; }
			if (msg.ready) { readyResolve(); continue; }
			const waiter = msg.id ? pending.get(msg.id) : undefined;
			if (!waiter || !msg.id) continue;
			pending.delete(msg.id);
			if (msg.error) waiter.reject(new Error(msg.error)); else waiter.resolve(msg.text ?? "");
		}
	});
	child.stderr.on("data", (chunk: Buffer) => { stderr = (stderr + chunk.toString("utf8")).slice(-2000); });
	const die = (reason: string) => {
		const error = new Error(`Local transcription stopped: ${reason}`);
		readyReject(error);
		for (const waiter of pending.values()) waiter.reject(error);
		pending.clear();
		if (holder.__lhSttWorker?.child === child) holder.__lhSttWorker = null;
	};
	child.on("error", (e) => die(e.message));
	child.on("exit", (code) => die(`exit ${code}${stderr ? `: ${stderr.trim().split("\n").pop()}` : ""}`));
	child.stdin.on("error", () => {}); // EPIPE surfaces through the exit handler
	return { child, ready, pending, queue: Promise.resolve() };
}

function worker(): Worker {
	return (holder.__lhSttWorker ??= startWorker());
}

/** Load the model ahead of the first dictation (best effort). */
export function warmLocalStt(): void {
	if (localSttAvailable()) void worker().ready.catch(() => {});
}

/**
 * A short opening sentence in the dictation language. Whisper continues "in the
 * voice" of its prompt, which keeps short or musical-sounding audio in the
 * chosen language instead of drifting into English lyrics. Deliberately
 * neutral (no topic), so it does not colour what is transcribed.
 */
const LANGUAGE_PROMPTS: Record<string, string> = {
	pt: "Transcrição de uma fala em português do Brasil, com pontuação e acentuação corretas.",
	en: "Transcription of speech in English, with correct punctuation.",
};
export function languagePrompt(language: string | null): string | null {
	return (language && LANGUAGE_PROMPTS[language]) || null;
}

let nextId = 0;

/** Transcribe 16 kHz mono signed 16-bit PCM. Requests run one at a time. */
export function transcribeLocal(pcm: Buffer, language: string | null): Promise<string> {
	const w = worker();
	const run = async (): Promise<string> => {
		await w.ready;
		const id = String(++nextId);
		return new Promise<string>((resolve, reject) => {
			const timer = setTimeout(() => {
				w.pending.delete(id);
				reject(new Error("Local transcription timed out"));
			}, REQUEST_TIMEOUT_MS);
			w.pending.set(id, {
				resolve: (text) => { clearTimeout(timer); resolve(text); },
				reject: (error) => { clearTimeout(timer); reject(error); },
			});
			w.child.stdin.write(JSON.stringify({ id, language, prompt: languagePrompt(language), bytes: pcm.length }) + "\n");
			w.child.stdin.write(pcm);
		});
	};
	const result = w.queue.then(run, run);
	w.queue = result.catch(() => {});
	return result;
}
