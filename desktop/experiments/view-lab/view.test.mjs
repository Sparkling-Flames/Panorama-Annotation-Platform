import test from "node:test";
import assert from "node:assert/strict";
import { delta, unproject, project } from "../../src/geometry/index.ts";
import { lens, level, canLevel } from "./view.mjs";
import { addPair, closeRing } from "../../src/editor/editing.ts";

test("ED8 pitched field straddles the seam and clips the rear hemisphere", () => {
  const view = lens(800, 500, 0.999, 0.33, 90);
  for (const u of [0.997, 0.004]) {
    const p = view.screen({ u, v: 0.29 });
    const uv = view.uv(p.x, p.y);
    assert.ok(Math.abs(delta(uv.u, u)) < 1e-9 && Math.abs(uv.v - 0.29) < 1e-9);
  }
  assert.equal(view.screen({ u: 0.499, v: 0.67 }), null);
});

test("MA9 preview alone never unlocks height, and equal heights preserve floor coordinates", () => {
  const ring = closeRing(
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].reduce(
      (r, [x, z], i) => {
        const { top, bottom } = unproject(x, z, 1.6 + i / 10);
        return addPair(r, top, bottom);
      },
      { id: "room", closed: false, pairs: [] },
    ),
  );
  const result = { ok: true, ring, angle: 0 };
  assert.equal(canLevel(result, false), false);
  assert.equal(canLevel(result, true), true);
  assert.equal(canLevel({ ...result, angle: 0.1 }, true), false);
  const copy = level(ring, 1.75);
  for (const [i, p] of copy.pairs.entries()) {
    assert.deepEqual(p.bottom, ring.pairs[i].bottom);
    assert.equal(p.top.u, ring.pairs[i].top.u);
    assert.ok(Math.abs(project(p).h - 1.75) < 1e-9);
  }
  ring.pairs[0].locked = true;
  assert.equal(canLevel(result, true), false);
});
