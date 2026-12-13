"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SettingsIcon } from "lucide-react";
import { MenuShell } from "@/components/menu-shell";
import { Hint } from "@/components/ui/hint";
import { isDictationActive, useDictationActive } from "@/components/dictation-state";
import {
	DEFAULT_MIC_SETTINGS, MIC_GAIN_MAX, MIC_GAIN_MIN, setMicSettings, useMicSettings,
} from "@/components/dictation-mic";
import { METER_TICK_MS, rmsToMeter, type Dictation } from "@/components/dictation";

/*
 * Gear beside the Dictate button: microphone choice, software volume, the
 * three browser audio filters, and a Test run that shows the level meter and
 * the transcript live in the menu — without touching the message field.
 * The open/test state is module-level because the bar swaps its layout the
 * moment a run starts (the component remounts; the menu must survive).
 */
const TEST_ID = "mic-test";
let ui = { open: false, testing: false, text: "" };
const uiListeners = new Set<() => void>();
function setUi(patch: Partial<typeof ui>) {
	ui = { ...ui, ...patch };
	for (const listener of uiListeners) listener();
}
function useUi() {
	return useSyncExternalStore(
		(l) => { uiListeners.add(l); return () => { uiListeners.delete(l); }; },
		() => ui,
		() => ui,
	);
}

export function DictationMicSettings({ dictation }: { dictation: Dictation }) {
	const mic = useMicSettings();
	const { open, testing, text } = useUi();
	const active = useDictationActive();
	const triggerRef = useRef<HTMLButtonElement>(null);
	const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
	const running = testing && active; // a normal dictation run locks the gear
	const locked = active && !testing;

	// A test that ended on its own (Esc, error) clears its flag.
	useEffect(() => { if (testing && !active) setUi({ testing: false }); }, [testing, active]);

	const refreshDevices = () => {
		navigator.mediaDevices?.enumerateDevices().then((all) => setDevices(all.filter((d) => d.kind === "audioinput"))).catch(() => {});
	};
	useEffect(() => {
		if (!open) return;
		refreshDevices();
		navigator.mediaDevices?.addEventListener?.("devicechange", refreshDevices);
		return () => navigator.mediaDevices?.removeEventListener?.("devicechange", refreshDevices);
	}, [open, running]);

	const close = () => {
		if (isDictationActive() && ui.testing) dictation.toggleFor({ id: TEST_ID, append: () => {} }); // stop the test
		setUi({ open: false, testing: false });
	};
	useEffect(() => { if (locked && open) setUi({ open: false }); }, [locked, open]);

	const toggleTest = () => {
		if (running) {
			dictation.toggleFor({ id: TEST_ID, append: () => {} });
			return;
		}
		setUi({ testing: true, text: "" });
		dictation.toggleFor({
			id: TEST_ID,
			append: (t) => setUi({ text: t }),
			live: (t) => setUi({ text: t ?? "" }),
		});
	};

	return <>
		<Hint label={locked ? "Microphone settings (locked while dictating)" : "Microphone settings"} side="top">
			<button
				ref={triggerRef}
				type="button"
				data-testid="dictation-mic-settings"
				aria-label="Microphone settings"
				aria-expanded={open}
				disabled={locked}
				onClick={() => (open ? close() : setUi({ open: true }))}
				className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border/50 bg-card/50 text-muted-foreground/80 shadow-lg backdrop-blur transition-colors hover:border-border hover:text-muted-foreground disabled:opacity-50"
			>
				<SettingsIcon className="size-3.5" />
			</button>
		</Hint>
		{open && !locked && <MenuShell
			anchorRef={triggerRef}
			testid="dictation-mic-menu"
			onClose={(reason) => { close(); if (reason === "escape") triggerRef.current?.focus(); return "closed"; }}
			preferredSide="up"
			menuClass="flex w-80 max-w-[calc(100vw-1rem)] flex-col gap-3 rounded-xl border border-border bg-card p-3 text-xs shadow-xl"
		>
			<label className="flex flex-col gap-1">
				<span className="text-muted-foreground">Microphone</span>
				<select
					data-testid="dictation-mic-device"
					value={mic.deviceId ?? ""}
					disabled={running}
					onChange={(e) => setMicSettings({ deviceId: e.target.value || null })}
					className="h-7 rounded-md border border-border bg-background px-2 text-card-foreground"
				>
					<option value="">System default</option>
					{devices.filter((d) => d.deviceId && d.deviceId !== "default").map((d, i) => (
						<option key={d.deviceId} value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>
					))}
				</select>
			</label>
			<label className="flex flex-col gap-1">
				<span className="flex justify-between text-muted-foreground">
					<span>Volume</span>
					<span data-testid="dictation-mic-gain-value">{mic.gain.toFixed(1)}×</span>
				</span>
				<input
					type="range"
					data-testid="dictation-mic-gain"
					min={MIC_GAIN_MIN}
					max={MIC_GAIN_MAX}
					step={0.1}
					value={mic.gain}
					onChange={(e) => setMicSettings({ gain: Number(e.target.value) })}
				/>
			</label>
			{([
				["noiseSuppression", "Noise suppression", "Can distort a weak microphone; try it off."],
				["autoGainControl", "Auto gain", "Lets the browser adjust the volume by itself."],
				["echoCancellation", "Echo cancellation", "Useful with speakers; harmless with a headset."],
			] as const).map(([key, label, hint]) => (
				<label key={key} className="flex items-start gap-2" title={hint}>
					<input
						type="checkbox"
						data-testid={`dictation-mic-${key}`}
						checked={mic[key]}
						disabled={running}
						onChange={(e) => setMicSettings({ [key]: e.target.checked })}
						className="mt-0.5"
					/>
					<span className="flex flex-col"><span className="text-card-foreground">{label}</span><span className="text-muted-foreground">{hint}</span></span>
				</label>
			))}
			<div className="flex items-center justify-between gap-2">
				<button
					type="button"
					data-testid="dictation-mic-test"
					onClick={toggleTest}
					disabled={dictation.phase === "stopping"}
					className="h-7 rounded-md border border-border/60 px-3 text-card-foreground transition-colors hover:bg-accent"
				>
					{running ? "Stop test" : "Test"}
				</button>
				<button
					type="button"
					disabled={running}
					onClick={() => setMicSettings(DEFAULT_MIC_SETTINGS)}
					className="text-muted-foreground underline-offset-2 hover:underline disabled:opacity-50"
				>
					Reset
				</button>
			</div>
			{(running || text) && <div className="flex flex-col gap-2" data-testid="dictation-mic-test-panel">
				<TestMeter levelRef={dictation.levelRef} running={running} />
				<div data-testid="dictation-mic-test-text" className="min-h-12 rounded-md border border-border/60 bg-background/60 p-2 text-card-foreground">
					{text || <span className="text-muted-foreground">Speak now…</span>}
				</div>
			</div>}
		</MenuShell>}
	</>;
}

function TestMeter({ levelRef, running }: { levelRef: { current: number }; running: boolean }) {
	const [level, setLevel] = useState(0);
	useEffect(() => {
		if (!running) { setLevel(0); return; }
		const id = setInterval(() => setLevel(rmsToMeter(levelRef.current)), METER_TICK_MS);
		return () => clearInterval(id);
	}, [running, levelRef]);
	return <div className="h-2 w-full overflow-hidden rounded-full bg-foreground/10" data-testid="dictation-mic-level">
		<div className="h-full rounded-full bg-foreground/60 transition-[width] duration-75" style={{ width: `${Math.round(level * 100)}%` }} />
	</div>;
}
