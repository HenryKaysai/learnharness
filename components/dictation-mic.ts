"use client";

import { useSyncExternalStore } from "react";

/**
 * Per-computer microphone tuning for dictation (a mic is a property of the
 * machine, so this lives in localStorage, never in the synced settings).
 * Noise suppression and auto-gain default OFF: on a weak laptop mic they
 * distort the voice and hurt Whisper more than they help.
 */
export interface MicSettings {
	/** null = the system default microphone. */
	deviceId: string | null;
	/** Software volume applied before everything (meter, Whisper, Deepgram). */
	gain: number;
	noiseSuppression: boolean;
	autoGainControl: boolean;
	echoCancellation: boolean;
}

export const MIC_GAIN_MIN = 0.5;
export const MIC_GAIN_MAX = 4;
export const DEFAULT_MIC_SETTINGS: MicSettings = {
	deviceId: null,
	gain: 1,
	noiseSuppression: false,
	autoGainControl: false,
	echoCancellation: true,
};
const KEY = "lh.dictation.mic";

function sanitize(raw: unknown): MicSettings {
	const r = (raw && typeof raw === "object" ? raw : {}) as Partial<MicSettings>;
	const gain = typeof r.gain === "number" && Number.isFinite(r.gain)
		? Math.min(MIC_GAIN_MAX, Math.max(MIC_GAIN_MIN, r.gain))
		: DEFAULT_MIC_SETTINGS.gain;
	return {
		deviceId: typeof r.deviceId === "string" && r.deviceId ? r.deviceId : null,
		gain,
		noiseSuppression: typeof r.noiseSuppression === "boolean" ? r.noiseSuppression : DEFAULT_MIC_SETTINGS.noiseSuppression,
		autoGainControl: typeof r.autoGainControl === "boolean" ? r.autoGainControl : DEFAULT_MIC_SETTINGS.autoGainControl,
		echoCancellation: typeof r.echoCancellation === "boolean" ? r.echoCancellation : DEFAULT_MIC_SETTINGS.echoCancellation,
	};
}

let snapshot: MicSettings | null = null;
const listeners = new Set<(settings: MicSettings) => void>();

export function getMicSettings(): MicSettings {
	if (snapshot) return snapshot;
	let parsed: unknown = null;
	try {
		if (typeof localStorage !== "undefined") parsed = JSON.parse(localStorage.getItem(KEY) ?? "null");
	} catch {}
	return (snapshot = sanitize(parsed));
}

export function setMicSettings(patch: Partial<MicSettings>): void {
	snapshot = sanitize({ ...getMicSettings(), ...patch });
	try { localStorage.setItem(KEY, JSON.stringify(snapshot)); } catch {}
	for (const listener of listeners) listener(snapshot);
}

/** Non-React subscription (the live capture graph follows the volume slider). */
export function subscribeMicSettings(listener: (settings: MicSettings) => void): () => void {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
}

export function useMicSettings(): MicSettings {
	return useSyncExternalStore(
		(onChange) => subscribeMicSettings(onChange),
		getMicSettings,
		() => DEFAULT_MIC_SETTINGS,
	);
}

/** The getUserMedia audio constraints for these settings. */
export function micConstraints(settings: MicSettings): MediaTrackConstraints {
	return {
		channelCount: 1,
		echoCancellation: settings.echoCancellation,
		noiseSuppression: settings.noiseSuppression,
		autoGainControl: settings.autoGainControl,
		...(settings.deviceId ? { deviceId: { exact: settings.deviceId } } : {}),
	};
}
