import assert from "node:assert/strict";
import { it } from "node:test";
import { connectorStroke, nextVertexName, vertexStroke } from "../src/shapes.ts";
import { visibleStrokes, type Stroke } from "../src/strokes.ts";

const a = vertexStroke({ x: 0, y: 0 }, "A"), b = vertexStroke({ x: 200, y: 0 }, "B");

it("names vertices with the first free letter", () => {
  assert.equal(nextVertexName([]), "A"); assert.equal(nextVertexName([a, b]), "C"); assert.equal(nextVertexName([b]), "A");
});
it("snaps edges to vertex borders, bends reverse arrows and draws loops", () => {
  const edge = connectorStroke([a, b], { x: 5, y: 8 }, { x: 190, y: -6 }, false)!;
  assert.deepEqual([edge.points[0]!.x, edge.points.at(-1)!.x], [22, 178]);
  const forward = connectorStroke([a, b], a.vertex!, b.vertex!, true)!;
  const back = connectorStroke([a, b, forward], b.vertex!, a.vertex!, true)!;
  assert.ok(back.points.some(point => Math.abs(point.y) > 10));
  assert.ok(connectorStroke([a], a.vertex!, a.vertex!, true)!.points.some(point => point.y < -30));
  assert.equal(connectorStroke([], { x: 0, y: 0 }, { x: 3, y: 0 }, false), undefined);
});
it("erases a whole vertex with the ordinary eraser", () => {
  const eraser: Stroke = { tool: "eraser", points: [{ x: 0, y: -22, pressure: 0.5 }] };
  assert.deepEqual(visibleStrokes([a, b, eraser]), [b]);
});
