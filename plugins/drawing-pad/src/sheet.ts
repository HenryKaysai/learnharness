import type { PluginButtonProps, PluginFrontendContext, PluginSessionViewInput, PluginWidgetHandle } from "learnharness-plugin-api";
import { captureBackground } from "./capture.ts";
import { frame } from "./abort.ts";
import { PEN, ERASER, HAND, UNDO, VERTEX, EDGE, ARROW, TEXT, TABLE, RECT, ELLIPSE, TRIANGLE } from "./icons.ts";
import { PALETTE, geometricStroke, keepInk, paintTarget, recolored, cellAt, cellBox, parseTable, tableStroke, withCell, connectorStroke, nextVertexName, textStroke, vertexAt, vertexStroke } from "./shapes.ts";
import { referenceFor, mountReference } from "./reference.ts";
import { referenceBounds, viewOrigin } from "./geometry.ts";
import { paintSegment, paintStroke, paintStrokes, strokeBounds, visibleStrokes, visibleUnderEraser, type Point, type ShapeTool, type Stroke } from "./strokes.ts";
import type { PublishReason, SessionSheet, Sheets } from "./state.ts";
import { appPalette } from "./theme.ts";

export interface MountedSheet {
  flush(): void;
  dispose(): void;
  canUseEditingShortcuts(): boolean;
  canUndo(): boolean;
  undo(): void;
  togglePenEraser(): void;
  selectHand(): void;
}
export function mountSheet(container: HTMLElement, ctx: PluginFrontendContext, sheets: Sheets, state: SessionSheet,
  input: PluginSessionViewInput, signal: AbortSignal): MountedSheet {
  const root = document.createElement("div"); root.className = "drawing-pad-root";
  const toolbar = document.createElement("div"); toolbar.className = "drawing-pad-tools";
  toolbar.setAttribute("role", "group");
  const viewport = document.createElement("div"); viewport.className = "drawing-pad-viewport";
  viewport.tabIndex = -1; viewport.dataset.pluginInitialFocus = "";
  viewport.setAttribute("role", "group"); viewport.setAttribute("aria-label", "Drawing sheet");
  const paper = document.createElement("div"); paper.className = "drawing-pad-paper";
  const background = document.createElement("img"); background.alt = "Frozen question reference";
  background.className = "drawing-pad-background"; background.draggable = false;
  const canvas = document.createElement("canvas"); canvas.className = "drawing-pad-ink";
  canvas.setAttribute("aria-label", "Draw with a mouse or pen; pan with Hand or a right mouse drag");
  const status = document.createElement("div"); status.className = "drawing-pad-status"; status.setAttribute("role", "status");
  const shapes = document.createElement("div"); shapes.className = "drawing-pad-shapes";
  shapes.setAttribute("role", "group"); shapes.setAttribute("aria-label", "Graph shapes");
  paper.append(background, canvas); viewport.append(paper, status); root.append(toolbar, shapes, viewport); container.append(root);

  const buttons: PluginWidgetHandle<PluginButtonProps>[] = [];
  let disposed = false, preparing = !state.draft, active: Stroke | undefined, activeDraftId: number | undefined;
  let pointerId: number | undefined;
  /** A shape gesture rebuilds `active` from its first and latest positions. */
  let shape: { tool: ShapeTool; from: Point; to: Point } | undefined;
  let entry: { input: HTMLInputElement; commit(): void } | undefined;
  let panDrag: { x: number; y: number; pan: SessionSheet["pan"]; rightButton: boolean } | undefined;
  let reference: HTMLElement | undefined;
  let referenceMount: ReturnType<typeof mountReference> | undefined;
  let failure: string | undefined;
  // The first call fixes the context attributes. Keep this canvas CPU-backed:
  // an accelerated canvas made pan and erase frame times worse in device tests.
  let ink: CanvasRenderingContext2D | undefined;
  const inkContext = () => {
    ink ??= canvas.getContext("2d", { willReadFrequently: true }) ?? undefined;
    if (!ink) throw new Error("Could not create the drawing canvas.");
    return ink;
  };
  let view: { width: number; height: number; pixelRatio: number; zoom: number; origin: { x: number; y: number } } | undefined;
  let spaceHeld = false;
  let geometry: { left: number; top: number; originX: number; originY: number } | undefined;
  // What the canvas shows: `visible` (committed strokes, minus any under a live
  // eraser) painted for this draft, color, origin and bitmap size, plus the
  // live pen stroke `livePainted`, whose segments are drawn as they arrive.
  let painted: { draftId: number; color: string; zoom: number; originX: number; originY: number;
    pixelsWide: number; pixelsHigh: number; visible: readonly Stroke[] } | undefined;
  let livePainted: Stroke | undefined;
  let inkFrame: number | undefined;
  const toolButton = (label: string, onClick: () => void, icon?: string, parent = toolbar) => {
    const target = document.createElement("span"); parent.append(target);
    const handle = ctx.ui.mountButton(target, { label, title: label, onClick, variant: "outline", size: icon ? "icon-sm" : "sm",
      ...(icon ? { icon, iconOnly: true } : {}) }, { signal });
    buttons.push(handle); return handle;
  };
  const pen = toolButton("Pen", () => sheets.setTool(state, "pen"), PEN);
  const eraser = toolButton("Eraser", () => sheets.setTool(state, "eraser"), ERASER);
  const hand = toolButton("Hand", () => sheets.setTool(state, "hand"), HAND);
  const shapeButtons = ([["vertex", "Vertex", VERTEX], ["edge", "Edge", EDGE], ["arrow", "Arrow", ARROW], ["text", "Text", TEXT], ["table", "Table", TABLE], ["rect", "Rectangle", RECT], ["ellipse", "Ellipse", ELLIPSE], ["triangle", "Triangle", TRIANGLE]] as const)
    .map(([tool, label, icon]) => [tool, toolButton(label, () => sheets.setTool(state, tool), icon, shapes)] as const);
  const swatches = document.createElement("div"); swatches.className = "drawing-pad-colors";
  swatches.setAttribute("role", "group"); swatches.setAttribute("aria-label", "Paint color: click a swatch, then a vertex, shape or line");
  root.insertBefore(swatches, viewport);
  let paintColor: string = PALETTE[0];
  const swatchButtons = PALETTE.map(color => {
    const swatch = document.createElement("button"); swatch.type = "button"; swatch.style.background = color;
    swatch.title = swatch.ariaLabel = `Paint ${color}`;
    swatch.addEventListener("click", () => { paintColor = color; if (state.tool === "paint") renderChrome(); else sheets.setTool(state, "paint"); }, { signal });
    swatches.append(swatch); return [color, swatch] as const;
  });
  const commitHistory = (strokes: Stroke[]) => sheets.update(state, strokes);
  const editable = () => !disposed && !signal.aborted && !preparing && !failure && !!state.draft && pointerId === undefined;
  const canUseEditingShortcuts = () => {
    if (!editable()) return false;
    const focused = document.activeElement;
    return focused instanceof HTMLElement && root.contains(focused) && !focused.isContentEditable &&
      !focused.closest('input,textarea,select,[role="textbox"],[role="combobox"]');
  };
  const canUndo = () => editable() && !!state.draft?.strokes.length;
  const undoHistory = () => { if (canUndo()) commitHistory(state.draft!.strokes.slice(0, -1)); };
  const togglePenEraser = () => { if (editable()) sheets.setTool(state, state.tool === "pen" ? "eraser" : "pen"); };
  const selectHand = () => { if (editable()) sheets.setTool(state, "hand"); };
  const undo = toolButton("Undo", undoHistory, UNDO);
  const clear = toolButton("Clear", () => { if (pointerId === undefined && state.draft) commitHistory([]); });
  const sent = new Map<PluginWidgetHandle<PluginButtonProps>, Partial<PluginButtonProps>>();
  const setButton = (handle: PluginWidgetHandle<PluginButtonProps>, props: Pick<PluginButtonProps, "variant" | "disabled">) => {
    const last = sent.get(handle);
    if (last && last.variant === props.variant && last.disabled === props.disabled) return;
    sent.set(handle, { ...last, ...props }); handle.update(props);
  };
  const renderChrome = () => {
    if (disposed) return;
    const draft = state.draft;
    toolbar.setAttribute("aria-label", `Drawing tools. ${state.tool[0]!.toUpperCase()}${state.tool.slice(1)} selected.`);
    for (const [tool, handle] of shapeButtons) setButton(handle, { variant: state.tool === tool ? "secondary" : "outline", disabled: preparing || !!failure });
    for (const [color, swatch] of swatchButtons) {
      swatch.disabled = preparing || !!failure;
      swatch.classList.toggle("selected", state.tool === "paint" && color === paintColor);
    }
    setButton(pen, { variant: state.tool === "pen" ? "secondary" : "outline", disabled: preparing || !!failure });
    setButton(eraser, { variant: state.tool === "eraser" ? "secondary" : "outline", disabled: preparing || !!failure });
    setButton(hand, { variant: state.tool === "hand" ? "secondary" : "outline", disabled: preparing || !!failure });
    const historyDisabled = preparing || !!failure || pointerId !== undefined || !draft?.strokes.length;
    setButton(undo, { disabled: historyDisabled });
    setButton(clear, { disabled: historyDisabled });
    canvas.style.cursor = panDrag ? "grabbing" : state.tool === "hand" || spaceHeld ? "grab" : "default";
    status.hidden = !preparing && !failure;
    status.setAttribute("role", failure ? "alert" : "status");
    status.textContent = failure ?? (preparing ? "Preparing drawing sheet…" : "");
    paper.hidden = !draft || preparing || !!failure;
  };
  const layout = (): boolean => {
    const draft = state.draft;
    if (disposed || !draft) return false;
    // Keep the previous raster and its ink readable until the new palette
    // is ready to replace them together.
    paper.style.backgroundColor = draft.backgroundColor;
    const width = viewport.clientWidth, height = viewport.clientHeight;
    if (!width || !height) { view = undefined; return false; }
    const origin = viewOrigin(width, height, state.pan, draft.height), bounds = referenceBounds(draft.width, draft.height);
    background.hidden = !draft.background;
    if (draft.background && background.getAttribute("src") !== draft.background) background.src = draft.background;
    const zoom = state.zoom;
    background.style.width = `${draft.width * zoom}px`; background.style.height = `${draft.height * zoom}px`;
    background.style.left = `${origin.x + bounds.x * zoom}px`; background.style.top = `${origin.y + bounds.y * zoom}px`;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const pixelsWide = Math.max(1, Math.round(width * pixelRatio)), pixelsHigh = Math.max(1, Math.round(height * pixelRatio));
    let changed = !view || view.zoom !== state.zoom || view.width !== width || view.height !== height || view.origin.x !== origin.x || view.origin.y !== origin.y;
    if (canvas.width !== pixelsWide) { canvas.width = pixelsWide; changed = true; }
    if (canvas.height !== pixelsHigh) { canvas.height = pixelsHigh; changed = true; }
    view = { width, height, pixelRatio, zoom: state.zoom, origin };
    if (changed) geometry = undefined;
    return changed;
  };
  const inView = (stroke: Stroke) => {
    const box = strokeBounds(stroke), z = view!.zoom, left = -view!.origin.x / z, top = -view!.origin.y / z;
    return box.right >= left && box.left <= left + view!.width / z && box.bottom >= top && box.top <= top + view!.height / z;
  };
  /** Bring the canvas to the current draft with the least painting: nothing
   * when it already shows the target, just the appended strokes when the
   * target extends what is shown, otherwise one full repaint. */
  const syncInk = () => {
    const draft = state.draft;
    if (disposed || !draft || !view) return;
    // A density-only monitor change need not resize the CSS content box.
    // Reconcile on ordinary input, but leave unchanged gestures incremental.
    if (view.pixelRatio !== Math.min(window.devicePixelRatio || 1, 2)) { layout(); if (!view) return; }
    const live = active && activeDraftId === draft.id ? active : undefined;
    let target = visibleStrokes(draft.strokes);
    if (live?.tool === "eraser") target = visibleUnderEraser(target, live);
    const context = inkContext();
    // A lost context has no usable bitmap or world transform. Keep collecting
    // input, but never remember failed paint commands as a current display.
    if (context.isContextLost()) { painted = undefined; livePainted = undefined; return; }
    if (painted && painted.draftId === draft.id && painted.color === draft.color && painted.zoom === view.zoom && painted.originX === view.origin.x &&
      painted.originY === view.origin.y && painted.pixelsWide === canvas.width && painted.pixelsHigh === canvas.height) {
      if (target === painted.visible) return;
      const shown = painted.visible;
      let prefix = shown.length <= target.length;
      for (let i = 0; prefix && i < shown.length; i++) prefix = shown[i] === target[i];
      const appended = prefix ? target.slice(shown.length) : [];
      // Appended strokes go on top of everything shown, including the live
      // stroke, so with a live stroke on the canvas the only appendable stroke
      // is that live stroke itself (just committed, already drawn).
      if (prefix && (!livePainted || !appended.length || (appended.length === 1 && appended[0] === livePainted))) {
        for (const stroke of appended) if (stroke !== livePainted) paintStroke(context, stroke, draft.color);
        painted.visible = target;
        return;
      }
    }
    // paintStrokes leaves this transform set for incremental painting; a canvas
    // resize resets it, and always lands here through the size check above.
    paintStrokes(context, view!.width, view!.height, target.filter(inView), draft.color, view!.origin, view!.zoom);
    painted = { draftId: draft.id, color: draft.color, zoom: view.zoom, originX: view.origin.x, originY: view.origin.y,
      pixelsWide: canvas.width, pixelsHigh: canvas.height, visible: target };
    if (live?.tool === "pen") { paintStroke(context, live, draft.color); livePainted = live; }
    else livePainted = undefined;
  };
  const cancelInk = () => { if (inkFrame !== undefined) { cancelAnimationFrame(inkFrame); inkFrame = undefined; } };
  const scheduleInk = () => {
    if (disposed || inkFrame !== undefined) return;
    inkFrame = requestAnimationFrame(() => { inkFrame = undefined; layout(); syncInk(); });
  };
  /** Discrete events apply a pending frame now, so state read right after them is current. */
  const applyScheduledInk = () => { if (inkFrame !== undefined) { cancelInk(); layout(); syncInk(); } };
  const render = () => {
    if (disposed) return;
    cancelInk(); renderChrome(); layout(); syncInk();
  };
  const measure = () => {
    const rect = canvas.getBoundingClientRect(), origin = viewOrigin(rect.width, rect.height, state.pan, state.draft!.height);
    return geometry = { left: rect.left, top: rect.top, originX: origin.x, originY: origin.y };
  };
  const point = (event: PointerEvent): Point => {
    const at = geometry ?? measure();
    return { x: (event.clientX - at.left - at.originX) / state.zoom, y: (event.clientY - at.top - at.originY) / state.zoom,
      pressure: event.pointerType === "pen" && event.pressure > 0 ? event.pressure : 0.5 };
  };
  const visibleNow = () => visibleStrokes(state.draft!.strokes);
  const buildShape = (): Stroke => {
    const { tool, from, to } = shape!;
    if (tool === "vertex") return vertexStroke(to, nextVertexName(visibleNow()));
    if (tool === "rect" || tool === "ellipse" || tool === "triangle") return geometricStroke(tool, from, to) ?? { tool: "pen", points: [] };
    return connectorStroke(visibleNow(), from, to, tool === "arrow") ?? { tool: "pen", points: [] };
  };
  const showShape = () => { active = buildShape(); painted = undefined; livePainted = undefined; scheduleInk(); };
  /** One floating input over the sheet. `done` runs once with the trimmed text,
   * or undefined when cancelled; returning false keeps the input open. */
  const openInput = (where: { x: number; y: number }, value: string, label: string, done: (text: string | undefined) => boolean | void,
    keys?: (event: KeyboardEvent, input: HTMLInputElement) => (() => void) | undefined) => {
    if (!view) return;
    const input = document.createElement("input"); input.className = "drawing-pad-entry"; input.maxLength = 60;
    input.setAttribute("aria-label", label); input.title = label; input.value = value;
    input.style.left = `${where.x * state.zoom + view.origin.x}px`; input.style.top = `${where.y * state.zoom + view.origin.y}px`;
    let closed = false;
    const close = (keep: boolean, force = true) => {
      if (closed) return true;
      closed = true;
      if (done(keep ? input.value.trim() : undefined) === false && !force) { closed = false; return false; }
      if (entry?.input === input) entry = undefined;
      input.remove();
      return true;
    };
    entry = { input, commit: () => { close(true); } };
    input.addEventListener("keydown", event => {
      event.stopPropagation();
      const next = keys?.(event, input);
      if (next || event.key === "Enter") {
        event.preventDefault();
        if (close(true, false)) { if (next) next(); else viewport.focus({ preventScroll: true }); }
      }
      else if (event.key === "Escape") { event.preventDefault(); close(false); viewport.focus({ preventScroll: true }); }
    });
    input.addEventListener("blur", () => { close(true); });
    viewport.append(input); input.focus(); input.select();
    return input;
  };
  /** Type a weight or note at a point; on a vertex, rename it. */
  const openText = (where: Point) => {
    const draft = state.draft;
    if (!draft) return;
    const renamed = vertexAt(visibleNow(), where);
    openInput(renamed?.vertex ?? where, renamed?.label?.text ?? "", renamed ? "Vertex name" : "Text", text => {
      const current = state.draft;
      if (!text || !current || current.id !== draft.id) return;
      if (!renamed) commitHistory([...current.strokes, textStroke(where, text)]);
      else if (text !== renamed.label?.text) commitHistory([...current.strokes, { ...keepInk(vertexStroke(renamed.vertex!, text), renamed), replaces: renamed }]);
    });
  };
  /** Tab and arrows walk the cells; Enter goes down. */
  const openCell = (table: Stroke, row: number, column: number) => {
    const draft = state.draft;
    if (!draft) return;
    const box = cellBox(table, row, column), rows = table.table!.cells.length, columns = table.table!.widths.length;
    let latest = table;
    const input = openInput(box, table.table!.cells[row]![column]!, `Row ${row + 1}, column ${column + 1}`, text => {
      const current = state.draft;
      if (text === undefined || !current || current.id !== draft.id || text === table.table!.cells[row]![column]) return;
      latest = withCell(table, row, column, text);
      commitHistory([...current.strokes, latest]);
    }, (event, field) => {
      const go = (r: number, c: number) => r >= 0 && r < rows && c >= 0 && c < columns ? () => openCell(latest, r, c) : undefined;
      const index = row * columns + column + (event.shiftKey ? -1 : 1);
      if (event.key === "Tab") return go(Math.floor(index / columns), ((index % columns) + columns) % columns);
      if (event.key === "Enter" || event.key === "ArrowDown") return go(row + 1, column);
      if (event.key === "ArrowUp") return go(row - 1, column);
      if (event.key === "ArrowLeft" && field.selectionEnd === 0) return go(row, column - 1);
      if (event.key === "ArrowRight" && field.selectionStart === field.value.length) return go(row, column + 1);
      return undefined;
    });
    if (input) input.style.width = `${Math.max(56, box.width)}px`;
  };
  const openTable = (where: Point) => {
    const draft = state.draft;
    if (!draft) return;
    const cell = cellAt(visibleNow(), where);
    if (cell) { openCell(cell.table, cell.row, cell.column); return; }
    let created: Stroke | undefined;
    const input = openInput(where, "", "New table: rows x columns (4x6) or names (A B C)", text => {
      const current = state.draft;
      if (!text || !current || current.id !== draft.id) return;
      const cells = parseTable(text);
      if (!cells) return false;
      created = tableStroke(where, cells);
      commitHistory([...current.strokes, created]);
    }, event => event.key === "Enter" && parseTable((event.target as HTMLInputElement).value)
      ? () => { if (created) openCell(created, Math.min(1, created.table!.cells.length - 1), Math.min(1, created.table!.widths.length - 1)); } : undefined);
    if (input) { input.placeholder = "4x6 or A B C"; input.style.width = "180px"; }
  };
  const paintAt = (where: Point) => {
    const current = state.draft, target = current && paintTarget(visibleNow(), where);
    if (current && target) commitHistory([...current.strokes, recolored(target, paintColor)]);
  };
  const flush = () => {
    entry?.commit();
    if (shape && active && !active.points.length) active = undefined;
    shape = undefined;
    const stroke = active, id = activeDraftId;
    active = undefined; activeDraftId = undefined; panDrag = undefined;
    const draft = state.draft;
    if (stroke && draft && draft.id === id) commitHistory([...draft.strokes, stroke]);
    // A discarded live stroke is still on the canvas: the next sync repaints.
    else if (stroke && stroke === livePainted) painted = undefined;
    livePainted = undefined;
  };
  const start = (event: PointerEvent) => {
    if (!state.draft || (state.tool !== "pen" && state.tool !== "eraser" && !(event.buttons & 32))) return;
    applyScheduledInk(); syncInk();
    activeDraftId = state.draft.id;
    active = { tool: (event.buttons & 32) !== 0 || state.tool === "eraser" ? "eraser" : "pen", points: [point(event)] };
    if (active.tool === "pen" && painted && view) {
      // The dot a full repaint would draw for point 0.
      paintSegment(inkContext(), active.points[0]!, active.points[0]!, state.draft.color); livePainted = active;
    }
    else if (active.tool === "eraser") syncInk();
    renderChrome();
  };
  const down = (event: PointerEvent) => {
    const rightButton = event.pointerType === "mouse" && event.button === 2;
    if (preparing || failure || !state.draft || pointerId !== undefined || event.pointerType === "touch" ||
      (event.pointerType !== "pen" && event.button !== 0 && !rightButton)) return;
    event.preventDefault(); viewport.focus({ preventScroll: true });
    pointerId = event.pointerId; canvas.setPointerCapture(event.pointerId);
    // Keep the pre-gesture opacity even if a pressure gap commits ink before release.
    toolbar.toggleAttribute("data-gesture-lock", state.draft.strokes.length > 0);
    if (rightButton || state.tool === "hand" || spaceHeld) {
      panDrag = { x: event.clientX, y: event.clientY, pan: state.pan, rightButton }; render();
    }
    else if (state.tool !== "pen" && state.tool !== "eraser" && !(event.buttons & 32)) {
      measure(); applyScheduledInk();
      const from = point(event);
      shape = { tool: state.tool as ShapeTool, from, to: from }; activeDraftId = state.draft.id;
      if (shape.tool === "vertex") showShape();
      renderChrome();
    }
    else if (event.pointerType !== "pen" || event.pressure > 0) { measure(); start(event); }
    else renderChrome();
  };
  const move = (event: PointerEvent) => {
    if (preparing || failure || !state.draft || pointerId !== event.pointerId) return;
    if (panDrag) {
      // Releasing Right while another mouse button is held emits pointermove,
      // not pointerup. End this gesture before any unheld movement can pan.
      if (panDrag.rightButton && (event.buttons & 2) === 0) { finish(event); return; }
      if (event.pointerType !== "pen" || event.pressure > 0) sheets.setPan(state,
        { x: panDrag.pan.x + event.clientX - panDrag.x, y: panDrag.pan.y + event.clientY - panDrag.y });
      return;
    }
    if (shape) {
      if (event.pointerType === "pen" && event.pressure <= 0) return;
      shape.to = point(event);
      if (shape.tool !== "text" && shape.tool !== "table" && shape.tool !== "paint") showShape();
      return;
    }
    if (state.tool === "hand") return;
    const coalesced = event.getCoalescedEvents?.() ?? [];
    for (const sample of coalesced.length ? coalesced : [event]) {
      if (sample.pointerType === "pen" && sample.pressure <= 0) { flush(); continue; }
      const nextTool = (sample.buttons & 32) !== 0 || state.tool === "eraser" ? "eraser" : "pen";
      if (active && active.tool !== nextTool) flush();
      if (!active) { start(sample); continue; }
      const next = point(sample);
      if (active.tool === "pen" && active === livePainted) paintSegment(inkContext(), active.points.at(-1)!, next, state.draft.color);
      active.points.push(next);
    }
    const draft = state.draft;
    if (draft && active?.tool === "eraser") scheduleInk();
  };
  const finish = (event: PointerEvent) => {
    if (pointerId !== event.pointerId) return;
    if (panDrag && event.type === "pointerup" && event.pointerType !== "pen") sheets.setPan(state,
      { x: panDrag.pan.x + event.clientX - panDrag.x, y: panDrag.pan.y + event.clientY - panDrag.y });
    let typeAt: (() => void) | undefined;
    if (shape) {
      if (event.type === "pointerup" && event.pointerType !== "pen") shape.to = point(event);
      if (shape.tool === "text" || shape.tool === "table" || shape.tool === "paint") {
        const open = shape.tool === "text" ? openText : shape.tool === "table" ? openTable : paintAt, where = shape.to;
        if (event.type === "pointerup") typeAt = () => open(where);
        shape = undefined; activeDraftId = undefined;
      }
      else { active = buildShape(); if (!active.points.length) active = undefined; shape = undefined; painted = undefined; livePainted = undefined; }
    }
    else if (active && event.type === "pointerup" && event.pointerType !== "pen") {
      const next = point(event);
      // This final segment is otherwise drawn only by a full repaint.
      if (active.tool === "pen" && active === livePainted && state.draft) paintSegment(inkContext(), active.points.at(-1)!, next, state.draft.color);
      active.points.push(next);
    }
    flush(); pointerId = undefined;
    toolbar.removeAttribute("data-gesture-lock");
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    applyScheduledInk(); renderChrome(); syncInk();
    typeAt?.();
  };
  // Context restoration resets both pixels and drawing state without changing
  // our draft/viewport keys. Reconstruct committed ink and any active gesture.
  // Do not preventDefault on loss: the browser owns automatic restoration.
  canvas.addEventListener("contextlost", () => { painted = undefined; livePainted = undefined; }, { signal });
  canvas.addEventListener("contextrestored", render, { signal });
  canvas.addEventListener("pointerdown", down, { signal });
  canvas.addEventListener("pointermove", move, { signal });
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"] as const) canvas.addEventListener(name, finish, { signal });
  canvas.addEventListener("contextmenu", event => event.preventDefault(), { signal });
  viewport.addEventListener("wheel", event => {
    event.preventDefault();
    const draft = state.draft;
    if (!(event.ctrlKey || event.metaKey) || !draft || preparing || failure) return;
    // Zoom about the cursor: the world point under it stays put.
    const rect = canvas.getBoundingClientRect(), cx = event.clientX - rect.left, cy = event.clientY - rect.top;
    const zoom = state.zoom, next = Math.min(4, Math.max(0.25, zoom * Math.exp(-event.deltaY * (event.deltaMode === 1 ? 16 : 1) * 0.002)));
    if (next === zoom) return;
    const origin = viewOrigin(rect.width, rect.height, state.pan, draft.height), k = next / zoom;
    sheets.setView(state, { x: state.pan.x + (cx - (cx - origin.x) * k) - origin.x, y: state.pan.y + (cy - (cy - origin.y) * k) - origin.y }, next);
  }, { signal, passive: false });
  // Hold Space and drag with the left button to move the sheet.
  const typing = () => { const focused = document.activeElement; return !focused || !root.contains(focused) || !!focused.closest('input,textarea,select,[contenteditable="true"]'); };
  const setSpace = (held: boolean) => { if (spaceHeld !== held) { spaceHeld = held; renderChrome(); } };
  document.addEventListener("keydown", event => { if (event.code === "Space" && !typing()) { event.preventDefault(); setSpace(true); } }, { signal, capture: true });
  document.addEventListener("keyup", event => { if (event.code === "Space") setSpace(false); }, { signal, capture: true });
  window.addEventListener("blur", () => setSpace(false), { signal });
  const changed = (reason: PublishReason) => {
    if (disposed) return;
    if (reason === "tool") { entry?.commit(); applyScheduledInk(); renderChrome(); syncInk(); }
    // Reference image and ink move together, in the same frame.
    else if (reason === "camera") { geometry = undefined; scheduleInk(); }
    else if (reason === "ink") { applyScheduledInk(); renderChrome(); syncInk(); }
    else render();
  };
  const unsubscribe = sheets.onChange(changed);
  const resize = new ResizeObserver(render); resize.observe(viewport);
  const dispose = () => {
    if (disposed) return;
    disposed = true; flush(); pointerId = undefined; cancelInk();
    unsubscribe(); resize.disconnect(); referenceMount?.dispose();
    for (const button of buttons) button.dispose();
    signal.removeEventListener("abort", dispose); root.remove();
  };
  signal.addEventListener("abort", dispose, { once: true });
  render();
  if (preparing) void (async () => {
    try {
      await frame(signal);
      signal.throwIfAborted();
      const width = viewport.clientWidth, height = viewport.clientHeight;
      const content = referenceFor(input);
      let slots: HTMLElement[] = [];
      if (content) {
        reference = document.createElement("div"); reference.className = "drawing-pad-reference";
        // CSS mirrors the native composer's normal question-content width,
        // independent of the viewport. Freeze that wrapping once for this sheet.
        reference.setAttribute("aria-hidden", "true");
        root.append(reference);
        referenceMount = mountReference(reference, ctx, content, signal); slots = referenceMount.slots;
      }
      let palette: string, sheet: Awaited<ReturnType<typeof captureBackground>>;
      do {
        palette = appPalette().key;
        sheet = await captureBackground(reference, slots, width, height, getComputedStyle(root).backgroundColor, signal);
      } while (palette !== appPalette().key);
      if (disposed || signal.aborted) return;
      preparing = false;
      sheets.create(state, { ...sheet, reference: content, palette });
    } catch (error) {
      if (!disposed && !signal.aborted) {
        preparing = false; failure = `Could not prepare the drawing background. ${error instanceof Error ? error.message : ""} Close and reopen Draw to try again.`;
        render();
      }
    } finally { referenceMount?.dispose(); reference?.remove(); }
  })();
  return { flush, dispose, canUseEditingShortcuts, canUndo, undo: undoHistory, togglePenEraser, selectHand };
}
