/** Graph shapes expressed as ordinary pen strokes, so undo, erase and export
 * need no second drawing model. */
import { labelWidth, ROW_HEIGHT, strokeBounds, type Point, type Stroke } from "./strokes.ts";
type Offset = { x: number; y: number };
export const VERTEX_RADIUS = 22;
const SNAP = 18;
const at = (x: number, y: number): Point => ({ x, y, pressure: 0.5 });

function circle(center: Offset, radius: number, from = 0, to = Math.PI * 2, steps = 40): Point[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const angle = from + (to - from) * i / steps;
    return at(center.x + radius * Math.cos(angle), center.y + radius * Math.sin(angle));
  });
}
export function vertexStroke(center: Offset, text: string): Stroke {
  const radius = Math.max(VERTEX_RADIUS, labelWidth(text) / 2 + 8);
  return { tool: "pen", points: circle(center, radius), vertex: { x: center.x, y: center.y, radius },
    label: { text, at: { x: center.x, y: center.y }, line: false } };
}
export function textStroke(center: Offset, text: string): Stroke {
  const half = labelWidth(text) / 2;
  return { tool: "pen", points: [at(center.x - half, center.y), at(center.x + half, center.y)],
    label: { text, at: { x: center.x, y: center.y }, line: true } };
}
/** First of A..Z, A1..Z1, ... that no visible vertex uses. */
export function nextVertexName(visible: readonly Stroke[]): string {
  const used = new Set(visible.filter(stroke => stroke.vertex).map(stroke => stroke.label?.text));
  for (let round = 0; ; round++) for (let i = 0; i < 26; i++) {
    const name = String.fromCharCode(65 + i) + (round || "");
    if (!used.has(name)) return name;
  }
}
/** Topmost visible vertex containing the point, with a small margin. */
export function vertexAt(visible: readonly Stroke[], point: Offset): Stroke | undefined {
  let best: Stroke | undefined, distance = Infinity;
  for (const stroke of visible) {
    if (!stroke.vertex) continue;
    const d = Math.hypot(point.x - stroke.vertex.x, point.y - stroke.vertex.y);
    if (d <= stroke.vertex.radius + SNAP && d <= distance) { best = stroke; distance = d; }
  }
  return best;
}
const same = (a: Offset, b: Offset) => a.x === b.x && a.y === b.y;
function head(tip: Offset, angle: number): Point[] {
  const wing = (side: number) => at(tip.x - 13 * Math.cos(angle + side), tip.y - 13 * Math.sin(angle + side));
  return [wing(0.45), at(tip.x, tip.y), wing(-0.45), at(tip.x, tip.y)];
}
/** An edge or arrow between two gesture ends, snapped to vertices. Undefined
 * when the gesture is too short to mean anything. */
export function connectorStroke(visible: readonly Stroke[], start: Offset, end: Offset, directed: boolean): Stroke | undefined {
  const a = vertexAt(visible, start)?.vertex, b = vertexAt(visible, end)?.vertex;
  if (a && b && same(a, b)) {
    // Self-loop above the vertex.
    const r = a.radius * 0.75, center = { x: a.x, y: a.y - a.radius - r * 0.55 };
    const points = circle(center, r, Math.PI * 0.75, Math.PI * 2.25);
    const tip = points.at(-1)!, before = points.at(-4)!;
    if (directed) points.push(...head(tip, Math.atan2(tip.y - before.y, tip.x - before.x)));
    return { tool: "pen", points, link: { from: { x: a.x, y: a.y }, to: { x: a.x, y: a.y } } };
  }
  const from = a ?? start, to = b ?? end;
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (length < 12 + (a?.radius ?? 0) + (b?.radius ?? 0) && !(a && b)) return undefined;
  // An arrow opposite an existing one bends aside instead of covering it.
  const reverse = directed && !!a && !!b && visible.some(stroke => stroke.link && same(stroke.link.from, b) && same(stroke.link.to, a));
  const bend = reverse ? 36 : 0;
  const control = { x: (from.x + to.x) / 2 - (to.y - from.y) / length * bend, y: (from.y + to.y) / 2 + (to.x - from.x) / length * bend };
  const trim = (center: Offset, toward: Offset, radius: number) => {
    const angle = Math.atan2(toward.y - center.y, toward.x - center.x);
    return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
  };
  const p = a ? trim(a, bend ? control : to, a.radius) : from, q = b ? trim(b, bend ? control : from, b.radius) : to;
  const steps = bend ? 24 : 1;
  const points = Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps, u = 1 - t;
    return bend ? at(u * u * p.x + 2 * u * t * control.x + t * t * q.x, u * u * p.y + 2 * u * t * control.y + t * t * q.y)
      : at(u * p.x + t * q.x, u * p.y + t * q.y);
  });
  if (directed) points.push(...head(q, Math.atan2(q.y - (bend ? control.y : p.y), q.x - (bend ? control.x : p.x))));
  return { tool: "pen", points, ...(a && b ? { link: { from: { x: a.x, y: a.y }, to: { x: b.x, y: b.y } } } : {}) };
}
const MAX_SIDE = 30;
const columnWidths = (cells: string[][]) => cells[0]!.map((_, c) => Math.max(40, ...cells.map(row => labelWidth(row[c]!) + 14)));
export function tableStroke(corner: Offset, cells: string[][]): Stroke {
  const widths = columnWidths(cells), right = corner.x + widths.reduce((a, b) => a + b, 0), bottom = corner.y + cells.length * ROW_HEIGHT;
  const points = [at(corner.x, corner.y), at(right, corner.y), at(right, bottom), at(corner.x, bottom), at(corner.x, corner.y)];
  return { tool: "pen", points, table: { at: { x: corner.x, y: corner.y }, widths, cells } };
}
/** "4x6" is rows by columns; two or more names make a matrix headed by them. */
export function parseTable(text: string): string[][] | undefined {
  const size = /^\s*(\d+)\s*[x×*]\s*(\d+)\s*$/i.exec(text);
  if (size) {
    const rows = Number(size[1]), columns = Number(size[2]);
    if (!rows || !columns || rows > MAX_SIDE || columns > MAX_SIDE) return undefined;
    return Array.from({ length: rows }, () => Array<string>(columns).fill(""));
  }
  const names = text.split(/[\s,;]+/).filter(Boolean);
  if (names.length < 2 || names.length >= MAX_SIDE) return undefined;
  return [["", ...names], ...names.map(name => [name, ...names.map(() => "")])];
}
export function cellAt(visible: readonly Stroke[], point: Offset): { table: Stroke; row: number; column: number } | undefined {
  for (let i = visible.length - 1; i >= 0; i--) {
    const table = visible[i]!.table;
    if (!table) continue;
    const row = Math.floor((point.y - table.at.y) / ROW_HEIGHT);
    let x = table.at.x;
    const column = table.widths.findIndex(width => point.x >= x && point.x < (x += width));
    if (column >= 0 && row >= 0 && row < table.cells.length) return { table: visible[i]!, row, column };
  }
  return undefined;
}
export function cellBox(stroke: Stroke, row: number, column: number): { x: number; y: number; width: number } {
  const table = stroke.table!;
  return { x: table.widths.slice(0, column).reduce((a, b) => a + b, table.at.x) + table.widths[column]! / 2,
    y: table.at.y + (row + 0.5) * ROW_HEIGHT, width: table.widths[column]! };
}
export function withCell(stroke: Stroke, row: number, column: number, text: string): Stroke {
  const cells = stroke.table!.cells.map(line => [...line]);
  cells[row]![column] = text;
  return { ...keepInk(tableStroke(stroke.table!.at, cells), stroke), replaces: stroke };
}

export const PALETTE = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#a855f7"] as const;
/** Rectangle, ellipse or triangle dragged from one corner of its box to the other. */
export function geometricStroke(kind: "rect" | "ellipse" | "triangle", from: Offset, to: Offset): Stroke | undefined {
  const left = Math.min(from.x, to.x), right = Math.max(from.x, to.x), top = Math.min(from.y, to.y), bottom = Math.max(from.y, to.y);
  if (right - left < 10 || bottom - top < 10) return undefined;
  const cx = (left + right) / 2, cy = (top + bottom) / 2;
  const points = kind === "rect" ? [at(left, top), at(right, top), at(right, bottom), at(left, bottom), at(left, top)]
    : kind === "triangle" ? [at(cx, top), at(right, bottom), at(left, bottom), at(cx, top)]
    : Array.from({ length: 49 }, (_, i) => at(cx + (right - left) / 2 * Math.cos(i * Math.PI / 24), cy + (bottom - top) / 2 * Math.sin(i * Math.PI / 24)));
  return { tool: "pen", points, closed: true };
}
function inside(points: readonly Point[], p: Offset): boolean {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]!, b = points[j]!;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}
function nearLine(points: readonly Point[], p: Offset, reach: number): boolean {
  return points.some((b, i) => {
    const a = points[Math.max(0, i - 1)]!, dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0;
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) <= reach;
  });
}
/** Topmost visible stroke under the point: inside a vertex or closed shape, or near a line. */
export function paintTarget(visible: readonly Stroke[], p: Offset): Stroke | undefined {
  for (let i = visible.length - 1; i >= 0; i--) {
    const stroke = visible[i]!, box = strokeBounds(stroke);
    if (p.x < box.left - 8 || p.x > box.right + 8 || p.y < box.top - 8 || p.y > box.bottom + 8) continue;
    if (stroke.vertex ? Math.hypot(p.x - stroke.vertex.x, p.y - stroke.vertex.y) <= stroke.vertex.radius + 6
      : stroke.closed ? inside(stroke.points, p) || nearLine(stroke.points, p, 8)
      : !stroke.table && stroke.points.length && nearLine(stroke.points, p, 10)) return stroke;
  }
  return undefined;
}
/** A recolored copy: vertices and closed shapes get fill and outline, lines just the ink. */
export function recolored(stroke: Stroke, color: string): Stroke {
  return { ...stroke, color, ...(stroke.vertex || stroke.closed ? { fill: color } : {}), replaces: stroke };
}
/** Carry color over to an edited copy of `old`. */
export function keepInk(next: Stroke, old: Stroke): Stroke {
  return { ...next, ...(old.color ? { color: old.color } : {}), ...(old.fill ? { fill: old.fill } : {}) };
}
