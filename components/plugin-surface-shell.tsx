"use client";

import { useCallback, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { InteractionLayerOwner, useInteractionLayer, type CloseOutcome } from "./interaction-layers";
import type { SurfaceBoundary } from "./plugin-surface-targets";
import type { PluginSurfaceProps } from "@/src/core";

interface SurfaceRuntime {
	signal: AbortSignal;
	report(error: unknown): void;
	dispose(): void;
}
const SIDE_KEY = "lh-side-surface-percent";
const clampSide = (percent: number) => Math.min(75, Math.max(25, Math.round(percent * 10) / 10));
function readSide(): number {
	try { const saved = Number(window.localStorage.getItem(SIDE_KEY)); return saved ? clampSide(saved) : 50; } catch { return 50; }
}
const EDITABLE_FIELDS = "input:not([type]), input[type='text'], input[type='search'], input[type='email'], input[type='url'], input[type='tel'], input[type='password'], input[type='number'], textarea, [contenteditable='true'], [contenteditable=''], [contenteditable='plaintext-only']";

function enterRegion(boundary: SurfaceBoundary, root: HTMLElement, remembered = false) {
	const { controller } = boundary;
	if (boundary.signal.aborted || !controller.isElementEligible(root)) return;
	const active = root.ownerDocument.activeElement;
	if (active instanceof HTMLElement && root.contains(active) && controller.isElementEligible(active)) return;
	const previous = remembered ? boundary.remembered.get(root) : undefined;
	if (previous && controller.isElementEligible(previous)) { previous.focus({ preventScroll: true }); return; }
	// Opt-in content entry only. Owning-page/native return policy is unchanged.
	if (root.hasAttribute("data-plugin-session-surface")) {
		const marked = [...root.querySelectorAll<HTMLElement>("[data-plugin-initial-focus]")].find(element => controller.isElementEligible(element));
		if (marked) {
			marked.focus({ preventScroll: true });
			if (root.ownerDocument.activeElement === marked) return;
		}
	}
	for (const field of root.querySelectorAll<HTMLElement>(EDITABLE_FIELDS)) {
		if (field.matches("[readonly], [aria-readonly='true']") || !controller.isElementEligible(field)) continue;
		field.focus({ preventScroll: true }); return;
	}
	const heading = root.querySelector<HTMLElement>("h1,h2,h3,h4,h5,h6,[role='heading']");
	if (heading && controller.isElementEligible(heading)) {
		if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
		heading.focus({ preventScroll: true });
	} else {
		// The semantic surface root is display:contents; focus its painted frame.
		const fallback = root.querySelector<HTMLElement>("[data-plugin-session-surface-frame]") ?? root;
		if (!fallback.hasAttribute("tabindex")) fallback.setAttribute("tabindex", "-1");
		fallback.focus({ preventScroll: true });
	}
}

/** A view, not a modal: no trap, global hiding, viewport portal or scroll lock. */
export function PluginSurface({ pluginId, title, background = "dimmed", placement = "cover", onClose, runtime, boundary, opener, children }: {
	pluginId?: string;
	title: string;
	background?: PluginSurfaceProps["background"];
	placement?: PluginSurfaceProps["placement"];
	onClose?: () => void | Promise<void>;
	runtime: SurfaceRuntime;
	boundary: SurfaceBoundary;
	opener: HTMLElement | null;
	children: ReactNode;
}) {
	const root = useRef<HTMLDivElement>(null);
	const popup = useRef<HTMLDivElement>(null);
	const layerId = useId();
	const controller = boundary.controller;
	const closing = useRef(false);
	const entered = useRef(false);
	const close = (): CloseOutcome => {
		if (closing.current || runtime.signal.aborted) return "closed";
		closing.current = true;
		try { void Promise.resolve(onClose?.()).catch(runtime.report); } catch (error) { runtime.report(error); }
		runtime.dispose();
		return "closed";
	};
	const focusInitial = useCallback(() => {
		if (controller.getTopLayer()?.id === layerId && root.current) enterRegion(boundary, root.current);
	}, [boundary, controller, layerId]);
	// Capture authority BEFORE useInteractionLayer's registration cleanup. A
	// covered disposal and a departing page have no return authority.
	useLayoutEffect(() => () => {
		if (boundary.signal.aborted || controller.getTopLayer()?.id !== layerId) return;
		const generation = controller.getGeneration() + 1;
		const revision = controller.getFocusRevision();
		queueMicrotask(() => {
			if (boundary.signal.aborted || controller.getGeneration() !== generation || controller.getFocusRevision() !== revision) return;
			if (controller.isElementEligible(opener)) { opener!.focus({ preventScroll: true }); return; }
			const foreground = [...controller.getSnapshot()].reverse().find(layer => layer.kind === "view" && layer.rootRef.current && boundary.stack?.contains(layer.rootRef.current));
			const surviving = foreground?.rootRef.current ?? boundary.body;
			enterRegion(boundary, surviving, true);
		});
	}, [boundary, controller, layerId, opener]);
	const layer = useInteractionLayer({
		id: layerId, kind: "view", aside: placement === "side", enabled: !runtime.signal.aborted && !boundary.signal.aborted,
		// Stack siblings share only the page owner, never another surface's
		// lifecycle (a menu/dialog may explicitly own a surface descendant).
		ownerId: controller.ownerOf(boundary.body)?.id ?? null,
		rootRef: root, portalRef: popup, onClose: close, focusInitial,
	});
	// The page body gives up the side width rather than being covered; the
	// divider on the frame's left edge moves it, and the choice is remembered.
	const [sidePercent, setSidePercent] = useState(readSide);
	const frame = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (placement !== "side") return;
		const { style } = boundary.body, original = style.paddingRight;
		style.paddingRight = `${sidePercent}%`;
		return () => { style.paddingRight = original; };
	}, [boundary, placement, sidePercent]);
	const saveSide = (percent: number) => { try { window.localStorage.setItem(SIDE_KEY, String(percent)); } catch {} };
	const dragDivider = (event: PointerEvent<HTMLDivElement>) => {
		const box = frame.current?.parentElement?.getBoundingClientRect();
		if (!box?.width || !(event.buttons & 1)) return;
		setSidePercent(clampSide((box.right - event.clientX) / box.width * 100));
	};
	const keyDivider = (event: KeyboardEvent<HTMLDivElement>) => {
		const step = event.key === "ArrowLeft" ? 2 : event.key === "ArrowRight" ? -2 : 0;
		if (!step) return;
		event.preventDefault(); const next = clampSide(sidePercent + step); setSidePercent(next); saveSide(next);
	};
	useLayoutEffect(() => {
		if (runtime.signal.aborted) return;
		if (boundary.signal.aborted || !boundary.stack?.isConnected || !boundary.body.isConnected) {
			runtime.report(new Error("Surface target is no longer active")); runtime.dispose(); return;
		}
		if (!layer.isTop || entered.current) return;
		entered.current = true;
		focusInitial();
	}, [boundary, runtime, layer.isTop, focusInitial]);
	return <InteractionLayerOwner.Provider value={layer.id}>
		<div ref={root} data-plugin-session-surface="" data-plugin-shortcut-owner={pluginId} data-interaction-layer={layer.id}
			role="region" aria-label={title} style={{ display: "contents" }}>
			<div ref={frame} data-plugin-session-surface-frame="" tabIndex={-1} aria-label={title}
				className={`pointer-events-auto absolute ${placement === "side" ? "inset-y-0 right-0 border-l border-border" : "inset-0"} flex min-h-0 flex-col overflow-hidden outline-none ${background === "opaque" ? "bg-background" : "bg-background/80 backdrop-blur-sm"}`}
				style={{ zIndex: 100 + layer.order, ...(placement === "side" ? { width: `${sidePercent}%` } : {}) }}>
			{placement === "side" && <div role="separator" aria-orientation="vertical" aria-label="Resize panel" tabIndex={0}
				aria-valuemin={25} aria-valuemax={75} aria-valuenow={Math.round(100 - sidePercent)} title="Drag to resize"
				onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); }}
				onPointerMove={dragDivider} onPointerUp={() => saveSide(sidePercent)} onKeyDown={keyDivider}
				className="absolute inset-y-0 left-0 z-20 w-2 -translate-x-1/2 cursor-col-resize touch-none hover:bg-border focus-visible:bg-border" />}
			<div className="min-h-0 w-full flex-1 overflow-y-auto">{children}</div>
			<button type="button" onClick={close} aria-label="Close" title="Close"
				className="absolute right-2 top-2 z-10 size-7 rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
				<svg viewBox="0 0 16 16" className="mx-auto size-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
					<path d="M4 4l8 8M12 4l-8 8" />
				</svg>
			</button>
			</div>
			{/* Same INTEGER rank, after the frame: even passive z-50 tooltips
			    paint above this frame, while the host remains below newer views.
			    No transform: fixed-position popup geometry remains viewport-based. */}
			<div ref={popup} data-interaction-popup-host={layer.id}
				className="pointer-events-none [&>*]:pointer-events-auto"
				style={{ position: "absolute", inset: 0, zIndex: 100 + layer.order }} />
		</div>
	</InteractionLayerOwner.Provider>;
}
