import assert from "node:assert/strict";
import { it } from "node:test";
import { geometricStroke, keepInk, paintTarget, recolored, cellAt, connectorStroke, nextVertexName, parseTable, tableStroke, vertexStroke, withCell } from "../src/shapes.ts";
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

it("builds sized tables and named matrices", () => {
  assert.deepEqual([parseTable("2x3")!.length, parseTable("2x3")![0]!.length], [2, 3]);
  assert.deepEqual(parseTable("A, B"), [["", "A", "B"], ["A", "", ""], ["B", "", ""]]);
  assert.equal(parseTable("0x3"), undefined); assert.equal(parseTable("oi"), undefined);
});
it("fills cells so that Undo restores the previous text", () => {
  const table = tableStroke({ x: 0, y: 0 }, parseTable("2x2")!);
  assert.deepEqual([cellAt([table], { x: 50, y: 40 })!.row, cellAt([table], { x: 50, y: 40 })!.column], [1, 1]);
  const filled = withCell(table, 1, 1, "um texto comprido");
  assert.ok(filled.table!.widths[1]! > 40);
  assert.deepEqual(visibleStrokes([table, a, filled]), [filled, a]);
  assert.deepEqual(visibleStrokes([table, a]), [table, a]);
});

it("draws geometric shapes by dragging and ignores tiny drags", () => {
  const box = geometricStroke("rect", { x: 100, y: 80 }, { x: 20, y: 10 })!;
  assert.deepEqual([box.points[0]!.x, box.points[0]!.y, box.closed], [20, 10, true]);
  assert.equal(geometricStroke("triangle", { x: 0, y: 0 }, { x: 4, y: 40 }), undefined);
  assert.equal(geometricStroke("ellipse", { x: 0, y: 0 }, { x: 60, y: 40 })!.points.length, 49);
});
it("paints vertices, closed shapes and lines, and Undo restores the original", () => {
  const shape = geometricStroke("rect", { x: 300, y: 0 }, { x: 400, y: 80 })!;
  const edge = connectorStroke([a, b], a.vertex!, b.vertex!, false)!;
  assert.equal(paintTarget([a, b, shape, edge], { x: 350, y: 40 }), shape);
  assert.equal(paintTarget([a, b, shape, edge], { x: 100, y: 3 }), edge);
  assert.equal(paintTarget([a, b, shape, edge], { x: 200, y: 150 }), undefined);
  const red = recolored(a, "#ef4444"), line = recolored(edge, "#22c55e");
  assert.deepEqual([red.fill, red.color, line.fill, line.color], ["#ef4444", "#ef4444", undefined, "#22c55e"]);
  assert.deepEqual(visibleStrokes([a, b, red]), [red, b]);
  assert.deepEqual(visibleStrokes([a, b]), [a, b]);
  assert.equal(keepInk(vertexStroke(a.vertex!, "Z"), red).fill, "#ef4444");
});
