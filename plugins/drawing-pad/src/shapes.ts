/** Graph shapes expressed as ordinary pen strokes, so undo, erase and export
 * need no second drawing model. */
import { labelWidth, type Point, type Stroke } from "./strokes.ts";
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
