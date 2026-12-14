import { test } from "node:test";
import assert from "node:assert/strict";
import type { Ring } from "../model.ts";
import { addPair, closeRing, reposition } from "../editor/editing.ts";
import { delta, fit, project, suggest, unproject } from "./index.ts";

function plan(...points: [number, number][]) {
  return closeRing(
    points.reduce<Ring>(
      (ring, [x, z]) => {
        const { top, bottom } = unproject(x, z, 2);
        return addPair(ring, top, bottom);
      },
      { id: "room", closed: false, pairs: [] },
    ),
  );
}

test("MA5 prefer a useful two-wall correction over barely moving the best-aligned walls", () => {
  const r = plan(
    [0.86, 0.002],
    [-0.852, 0.002],
    [-1.43, -0.016],
    [-1.142, -2.515],
    [1.286, -2.832],
    [1.444, -0.016],
  );
  const [a, b, , d, e, f] = r.pairs;
  r.closure = { groupId: "door", from: a.id, to: b.id, evidence: "inferred" };
  const prior = fit(r, { method: "gentle", edges: [e.id, f.id] });
  const { result, options } = suggest(r, { method: "gentle" });
  assert.ok(prior.ok && result.ok);
  assert.deepEqual(options.edges, [d.id, e.id]);
  assert.deepEqual(result.ring.pairs.slice(0, 2), [a, b]);
  assert.deepEqual(fit(r, options), result);
});

test("MA7 two exact right angles fix the axis even when the estimated direction differs", () => {
  const r = plan([-1, -1], [1, -1], [1, 1], [-1, 1.1]);
  const fitRoom = fit(r, { method: "straighten" });
  assert.ok(fitRoom.ok);
  assert.deepEqual(fitRoom.ring.pairs.slice(0, 2), r.pairs.slice(0, 2));
  const [, , c, d] = fitRoom.ring.pairs.map(project);
  assert.ok(Math.abs(c!.z - d!.z) < 1e-8);
});

// Only C missed its intended position. Pulling D toward it would spoil a good corner.
test("MA5 measured right angles stay put and the correction favours the less certain corner", () => {
  const r = plan([-2, -2], [2, -2], [2.035, 2.045], [-2, 2]);
  const [a, b, c, d] = r.pairs;
  const result = fit(r, { method: "gentle", axis: a.id });
  assert.ok(result.ok);
  const out = result.ring.pairs;
  assert.deepEqual(out[0], a);
  const shift = (target: Ring, i: number) =>
    Math.hypot(
      delta(r.pairs[i].bottom.u, target.pairs[i].bottom.u),
      (r.pairs[i].bottom.v - target.pairs[i].bottom.v) / 2,
    );
  const legacy = fit(r, { axis: a.id });
  assert.ok(legacy.ok);
  for (const i of [1, 3]) assert.ok(shift(result.ring, i) < shift(legacy.ring, i));
  const pinned = fit(r, { method: "gentle", axis: a.id, keep: d.id, edges: [c.id, d.id] });
  assert.ok(pinned.ok);
  assert.deepEqual(pinned.ring.pairs[3], d);
  assert.deepEqual(pinned.ring.pairs[1], b);
  const edit = { u: c.bottom.u, v: c.bottom.v + 0.01 };
  const manual = fit(reposition(r, c.id, "bottom", edit), { axis: a.id });
  assert.ok(manual.ok);
  assert.deepEqual(manual.ring.pairs[2].bottom.manual, edit);
  // A near and a far endpoint of one wall can both meet their 3 px limits.
  const depth = plan([-2, -1], [0.3, -1], [0.335, 3], [-2, 3]);
  const balanced = fit(depth, { method: "gentle", axis: depth.pairs[0].id });
  assert.ok(balanced.ok && balanced.score.maximum < 3);
});

test("MA5 a small plan displacement may erase a narrow wall in the photo", () => {
  const r = plan(
    [3, -3],
    [3, -0.5],
    [0.187, -0.5],
    [0.18, 0.75],
    [0.245, 1],
    [0.245, 3],
    [-2, 3],
    [-2, -3],
  );
  const options = { edges: [r.pairs[1].id, r.pairs[2].id], axis: r.pairs[0].id };
  assert.ok(fit(r, options).ok);
  const attempt = fit(r, { ...options, method: "gentle" });
  assert.ok(!attempt.ok);
  assert.ok(attempt.issues.some((i) => i.code === "width"));
});

test("MA5/6 a fixed B also keeps its right angle when refining C", () => {
  const r = plan([-2, -2], [2, -2], [2, 2], [-2.025, 1.97]);
  const [, b, c] = r.pairs;
  const next = fit(r, { method: "right", edges: [b.id, c.id] });
  assert.ok(!next.ok && next.issues.some((p) => p.code === "aligned" && p.ids.includes(b.id)));
  // Only 1.87 px at the near end of a short wall would turn 89.71° into 69.58°.
  const narrow = plan([1.9, -2], [2, -1.96], [1.92, 2], [-2, 2], [-2, -2.1], [2.31, -3.01]);
  const [a, mid] = narrow.pairs;
  const skew = fit(narrow, { method: "right", edges: [a.id, mid.id] });
  assert.ok(!skew.ok && skew.issues.some((p) => p.code === "aligned" && p.ids.includes(a.id)));
});

test("MA6 choose the feasible ray intersection with the smaller image shift", () => {
  const r = plan([1.63, 0.35], [1.9995, 0], [2.37, 0.35], [-2, 2], [-2, -2]);
  const [a, b] = r.pairs;
  const result = fit(r, { method: "right", edges: [a.id, b.id] });
  assert.ok(result.ok);
  // 1.88 is nearer on the floor, but would move the endpoints by more than 8 px.
  assert.ok(Math.abs(project(result.ring.pairs[1])!.x - 2.12) < 1e-8);
});

test("MA5 a visible bend must survive even when wall lengths and pixel shifts look safe", () => {
  const r = plan([-2.5, 1.7], [-2.7, -2.1], [2.4, -1.7], [2.7, 1.4], [0.9, 1.35]);
  const p = r.pairs;
  const result = fit(r, { method: "gentle", edges: [p[4].id, p[0].id] });
  assert.ok(!result.ok && result.issues.some((v) => v.code === "bend" && v.ids.includes(p[4].id)));
});

test("MA6 a few pixels near the horizon can move a far corner almost a camera height", () => {
  const r = plan([-7, 1], [-7.8, -0.8], [11, -0.8], [15, 1]);
  const result = fit(r, { method: "right", edges: [r.pairs[3].id, r.pairs[0].id] });
  assert.ok(!result.ok && result.issues.some((v) => v.code === "depth"));
});

test("MA3 a constraint placing a corner at the camera returns an issue", () => {
  const r = plan([0.2, -1], [-0.2, 0.2], [1, -0.2], [1, -1]);
  const [a, b, , d] = r.pairs;
  const attempt = fit(r, { edges: [a.id, b.id], axis: d.id });
  assert.ok(!attempt.ok);
});

test("MA5 the diagonal across one corner must not rotate a nearly aligned pair", () => {
  const r = plan([-2, -2], [0, -2], [2, -0.75], [2, 2.01], [-2.01, 2]);
  const { result, options } = suggest(r, { method: "gentle" });
  assert.ok(result.ok);
  assert.equal(options.edges?.length, 2);
  assert.deepEqual(result.ring.pairs.slice(1, 3), r.pairs.slice(1, 3));
  assert.deepEqual(fit(r, options), result);
});
