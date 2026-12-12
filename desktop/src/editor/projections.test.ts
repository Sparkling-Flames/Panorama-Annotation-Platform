import { strict as assert } from "node:assert";
import { test } from "node:test";
import { addPair, closeRing, toggleGap } from "./editing.ts";
import { sampleWall, surfaces } from "./projections.ts";
import type { Ring } from "../model.ts";

const room = [0.125, 0.375, 0.625, 0.875].reduce<Ring>(
  (r, u) => addPair(r, { u, v: 0.25 }, { u, v: 0.75 }),
  { id: "r", pairs: [], closed: false },
);
test("ED3/ED5 an open room has no lid or floor; a gap removes only its own wall", () => {
  const open = surfaces(room);
  assert.equal(open.walls.length, 3);
  assert.equal(open.faces.length, 0);
  const closed = surfaces(closeRing(room));
  assert.equal(closed.walls.length, 4);
  assert.equal(closed.faces.length, 2);
  const gap = surfaces(toggleGap(room, room.pairs[1].id));
  assert.deepEqual(
    gap.walls.map((w) => w.id),
    [room.pairs[0].id, room.pairs[2].id],
  );
  assert.equal(gap.faces.length, 0);
});
test("ED2/ED5 wall boundaries curve towards the nadir and zenith; seam takes the short arc", () => {
  const walls = surfaces(closeRing(room)).walls;
  const sample = sampleWall(walls[3]);
  assert.ok(sample.top.length > 2);
  const maxU = Math.max(...sample.top.map((q) => q.u)),
    minU = Math.min(...sample.top.map((q) => q.u));
  assert.ok(Math.abs(maxU - minU - 0.25) < 1e-8);
  const mid = sample.top.length >> 1;
  assert.ok(sample.top[mid].v < 0.25);
  assert.ok(sample.bottom[mid].v > 0.75);
});
test("ED3 no imaginary surface across an unparsable wall or a camera-crossing edge", () => {
  const bad = structuredClone(closeRing(room));
  bad.pairs[0].bottom.v = 0.45;
  const partial = surfaces(bad);
  assert.equal(partial.walls.length, 2);
  assert.equal(partial.faces.length, 0);
  const throughCamera = addPair(
    addPair({ id: "x", pairs: [], closed: false }, { u: 0.3, v: 0.25 }, { u: 0.3, v: 0.75 }),
    { u: 0.8, v: 0.25 },
    { u: 0.8, v: 0.75 },
  );
  assert.equal(surfaces(throughCamera).walls.length, 0);
});
