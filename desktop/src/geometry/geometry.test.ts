import { test } from "node:test";
import assert from "node:assert/strict";

import type { Endpoint, FitOptions, Pair, Ring } from "../model.ts";
import { closeRing, openRing, reposition, setStart, toggleGap } from "../editor/editing.ts";
import { rightAngles } from "./rightAngle.ts";
import {
  delta,
  fit,
  hasEdge,
  project,
  unproject,
  updateBaselines,
  validateRing,
  wrap,
} from "./index.ts";

function close(a: number, b: number) {
  assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);
}

function endpoint(id: string, u: number, v: number): Endpoint {
  return { id, u, v, original: { u, v }, source: "click" };
}

// Construct direct angular observations independently of the production unprojection.
function corner(id: string, x: number, z: number, h = 2): Pair {
  const r = Math.hypot(x, z);
  const u = (Math.atan2(x, -z) / (2 * Math.PI) + 0.5) % 1;
  return {
    id,
    top: endpoint(id + "t", u, Math.atan2(r, h - 1) / Math.PI),
    bottom: endpoint(id + "b", u, 1 - Math.atan(r) / Math.PI),
  };
}

type XZ = [number, number];
function room(points: XZ[]): Ring {
  return {
    id: "room",
    closed: true,
    pairs: points.map(([x, z], i) => corner(String.fromCharCode(65 + i), x, z)),
  };
}

function success(ring: Ring, options: FitOptions = {}) {
  const before = structuredClone(ring);
  const candidate = fit(ring, options);
  assert.deepEqual(ring, before);
  assert.ok(candidate.ok, JSON.stringify(candidate));
  assert.deepEqual(validateRing(candidate.ring), []);
  return candidate;
}

function failure(ring: Ring, options: FitOptions, code: string, id?: string) {
  const before = structuredClone(ring);
  const candidate = fit(ring, options);
  assert.deepEqual(ring, before);
  assert.equal(candidate.ok, false);
  const issue = candidate.issues.find((i) => i.code === code && (!id || i.ids.includes(id)));
  assert.ok(issue?.zh && issue.en, JSON.stringify(candidate));
}

test("DR3/MA3: a threshold crossing the camera is topology only; fitting fixes both ends", () => {
  const r = room([
    [-1, 0],
    [1, 0],
    [1.2, 2],
    [-1.1, 2],
  ]);
  failure(r, {}, "camera", "A");
  r.closure = { groupId: "door", from: "A", to: "B", evidence: "visible" };
  assert.deepEqual(validateRing(r), []);
  failure(r, { axis: "A" }, "axis");
  failure(r, { edges: ["D", "A", "B"] }, "selection");
  const invalid = structuredClone(r);
  Object.assign(invalid.closure!, { evidence: "uncertain" });
  failure(invalid, {}, "closure");
  const all = success(r, { axis: "C" });
  assert.deepEqual(all.ring.closure, r.closure);
  assert.deepEqual(all.ring.pairs.slice(0, 2), r.pairs.slice(0, 2));
  close(project(all.ring.pairs[2])!.x, 1);
  close(project(all.ring.pairs[3])!.x, -1);
  const local = success(r, { axis: "C", edges: ["B"] });
  assert.deepEqual(
    local.moves.map((m) => m.id),
    ["C"],
  );
  const crossed = room([
    [-1, 0],
    [1, 0],
    [1, 2],
    [-1, -1],
  ]);
  crossed.closure = r.closure;
  failure(crossed, {}, "intersection", "A");
});

test("DR3/MA3: automatic axes ignore an oblique closure while retaining all physical walls", () => {
  const r = room([
    [-1, 0.2],
    [1, 0.7],
    [1, 2.6],
    [-1, 2.3],
  ]);
  r.closure = { groupId: "door", from: "A", to: "B", evidence: "inferred" };
  const candidate = success(r);
  const length = Math.hypot(2, 0.3);
  close(candidate.angle, (Math.atan2(0.3, 2) * length) / (1.9 + 2.1 + length));
  assert.deepEqual(candidate.ring.pairs.slice(0, 2), r.pairs.slice(0, 2));
});

test("ED2: short arc midpoint crosses seam while preserving the independent clicks", () => {
  close(wrap(-0.01), 0.99);
  close(delta(0.99, 0.01), 0.02);
  close(delta(0.01, 0.99), -0.02);
  const p = { id: "A", top: endpoint("At", 0.99, 0.25), bottom: endpoint("Ab", 0.01, 0.75) };
  const g = project(p)!;
  close(g.x, 0);
  close(g.z, 1);
  close(g.h, 2);
  assert.deepEqual([p.top.u, p.bottom.u], [0.99, 0.01]);
  const back = unproject(0, 2, 2);
  close(back.top.u, 0);
  close(back.bottom.u, 0);
  close(back.top.v, 0.35241638235);
  close(back.bottom.v, 0.64758361765);
});

test("ED2–3: poles, horizon, ambiguous half-turn and invalid heights cannot become geometry", () => {
  const base = corner("A", 0, -1);
  for (const [top, bottom] of [
    [{ u: 0 }, {}],
    [{ v: 0 }, {}],
    [{ v: 1 }, {}],
    [{ v: 0.75 }, {}],
    [{ v: 0.95 }, {}],
    [{ u: -1 }, {}],
    [{ u: 1 }, {}],
    [{ v: NaN }, {}],
    [{}, { v: 1 }],
    [{}, { v: 0.5 }],
    [{}, { v: 0.5 + 1e-13 }],
    [{}, { v: 0.2 }],
  ]) {
    assert.equal(
      project({ ...base, top: { ...base.top, ...top }, bottom: { ...base.bottom, ...bottom } }),
      null,
    );
  }
});

test("ED3: explicit open end and multiple gaps do not create phantom edges", () => {
  const r = room([
    [-2, -1],
    [2, -1],
    [2, 1],
    [-2, 1],
  ]);
  r.closed = false;
  const edges = () => r.pairs.map((_, i) => hasEdge(r, i));
  assert.deepEqual(edges(), [true, true, true, false]);
  failure(r, {}, "open");
  r.pairs[1].gapAfter = r.pairs[3].gapAfter = true;
  assert.deepEqual(edges(), [true, false, true, false]);
  r.pairs[3].gapAfter = false;
  assert.deepEqual(edges(), [true, false, true, true]);
  r.closed = true;
  failure(r, {}, "gap", "B");
  r.pairs[1].gapAfter = false;
  assert.deepEqual(validateRing(r), []);
});

test("ED2–3: duplicate identities, intersections, folds, zero edges and walls through the camera", () => {
  const r = room([
    [-2, -1],
    [2, -1],
    [2, 1],
    [-2, 1],
  ]);
  r.pairs[1].top.id = r.pairs[0].bottom.id;
  failure(r, {}, "duplicate", "B");
  failure(
    room([
      [-1, -1],
      [2, 1],
      [-2, 1],
      [2, -1],
    ]),
    {},
    "intersection",
    "A",
  );
  failure(
    room([
      [-2, -2],
      [2, -2],
      [1, -2],
      [2, 1],
      [-2, 1],
    ]),
    {},
    "fold",
    "B",
  );
  failure(
    room([
      [-2, -1],
      [2, -1],
      [2, -1],
      [-2, 1],
    ]),
    {},
    "zero",
    "B",
  );
  failure(
    room([
      [-2, 0],
      [2, 0],
      [2, 1],
      [-2, 1],
    ]),
    {},
    "camera",
    "A",
  );
});

test("MA2: weighted fit recovers true directions of a rotated symmetric trapezoid", () => {
  const a = Math.PI / 6;
  const c = Math.cos(a),
    s = Math.sin(a);
  const coords: XZ[] = [
    [-2, -1],
    [2, -1],
    [2.1, 1],
    [-2.1, 1],
  ];
  const r = room(coords.map(([x, z]) => [x * c - z * s, x * s + z * c]));
  const answer = success(r);
  close(answer.angle, a);
  assert.equal(answer.moves.length, 4);
  for (const [i, p] of answer.ring.pairs.entries()) {
    const pt = project(p)!;
    close(pt.x * c + pt.z * s, Math.sign(coords[i][0]) * 2.05);
    close(-pt.x * s + pt.z * c, coords[i][1]);
    close(pt.h, 2);
    assert.equal(p.id, r.pairs[i].id);
    for (const side of ["top", "bottom"] as const) {
      assert.equal(p[side].id, r.pairs[i][side].id);
      assert.deepEqual(p[side].original, r.pairs[i][side].original);
      assert.equal(p[side].source, "assist");
    }
  }
});

test("MA2: locked reference keeps its horizontal separation, moved point keeps the original height", () => {
  const r = room([
    [0, -1],
    [3, -2],
    [3, 2],
    [-2, 2],
  ]);
  r.pairs[1].locked = true;
  r.pairs[1].top.u -= 0.003;
  r.pairs[1].bottom.u += 0.003;
  const answer = success(r, { axis: "C", edges: ["A"] });
  assert.deepEqual(answer.ring.pairs.slice(1), r.pairs.slice(1));
  assert.deepEqual(
    answer.moves.map((m) => m.id),
    ["A"],
  );
  close(answer.moves[0].distance, 1);
  const a = answer.ring.pairs[0];
  close(a.top.v, 0.35241638235);
  close(a.bottom.v, 0.64758361765);
  close(project(a)!.h, 2);
});

test("MA2: contiguous local range can wrap, unknown or disjoint selections are rejected", () => {
  const r = room([
    [-2, -2],
    [2, -1.9],
    [2, 2],
    [-1.9, 2],
  ]);
  success(r, { edges: ["D", "A"], axis: "C" });
  failure(r, { edges: ["D", "B"] }, "selection");
  failure(r, { edges: ["missing"] }, "selection");
  failure(r, { axis: "missing" }, "axis");
});

test("MA3: optional slanted wall stays fixed and incompatible selected locks are not relaxed", () => {
  const r = room([
    [-2, -2],
    [2, -2],
    [2, 1],
    [1, 2],
    [-2.2, 2.1],
  ]);
  r.pairs[2].locked = r.pairs[3].locked = true;
  const answer = success(r, { axis: "A" });
  assert.deepEqual(answer.ring.pairs.slice(2, 4), r.pairs.slice(2, 4));
  const conflict = room([
    [-2, -2],
    [2, -1.8],
    [2, 2],
    [-2, 2],
  ]);
  conflict.pairs[0].locked = conflict.pairs[1].locked = true;
  failure(conflict, { edges: ["A"], axis: "C" }, "locked", "A");
});

test("MA3: equal global minima or equal nearest axes prompt a choice", () => {
  const octagon = room(
    Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]),
  );
  failure(octagon, {}, "ambiguous");
  const bevel = room([
    [-2, -2],
    [2, -2],
    [2, 1],
    [1, 2],
    [-2, 2],
  ]);
  failure(bevel, { axis: "A" }, "diagonal", "C");
  failure(
    room([
      [-2, -1],
      [2, -1],
      [2, 1],
      [-2, 1],
    ]),
    {},
    "unchanged",
  );
});

test("MA3: reject disappearing or reversed angular span even when adjacent edge gets longer", () => {
  for (const ax of [1, 0.96]) {
    const r = room([
      [3, -3],
      [3, -0.5],
      [ax, -0.5],
      [1.2, 0.55],
      [1.5, 0.75],
      [1.5, 3],
      [-2, 3],
      [-2, -3],
    ]);
    failure(r, { edges: ["C"], axis: "A" }, "azimuth", "D");
  }
});

test("MA3: narrow recess keeps its turns; creating or removing a turn is blocked", () => {
  const notch = room([
    [-3, -3],
    [-0.4, -3],
    [-0.399, -2.8],
    [0.401, -2.8],
    [0.4, -3],
    [3, -3],
    [3, 3],
    [-3, 3],
  ]);
  const { ring } = success(notch, { axis: "A" });
  assert.equal(ring.pairs.length, 8);
  close(project(ring.pairs[2])!.z, -2.8);
  const straight = room([
    [-2, -1.8],
    [0, -1.9],
    [2, -2],
    [2, 2],
    [-2, 2],
  ]);
  failure(straight, { axis: "D", edges: ["A"] }, "turn", "B");
  const bent = room([
    [-2, -2],
    [0, -1.9],
    [2, -2],
    [2, 2],
    [-2, 2],
  ]);
  failure(bent, { axis: "D" }, "turn", "B");
});

// B–C is 1 unit long. Fitting A–B shortens it to 0.6, then C–D would take it to 0.4.
function shortWallRoom() {
  return room([
    [-2, 0.8],
    [1.5, 0],
    [1.5, 1],
    [2.5, 0.6],
    [2.5, 3],
    [-2, 3],
  ]);
}

test("MA3: a second fit may not halve a wall again; only manual changes to its plan reset the baseline", () => {
  const original = shortWallRoom();
  const r = updateBaselines({ ...original, pairs: [] }, original);
  close(r.pairs[1].baseline!, 1);
  const first = success(r, { axis: "E", edges: ["A"] }).ring;
  close(project(first.pairs[1])!.z, 0.4);
  close(first.pairs[1].baseline!, 1);
  const restart: Ring = JSON.parse(JSON.stringify(first));
  const second = { axis: "E", edges: ["C"] };
  failure(restart, second, "short", "B");
  const edit = structuredClone(restart);
  edit.pairs[1].top.v -= 0.01;
  edit.pairs.push(edit.pairs.shift()!);
  const rerooted = updateBaselines(restart, edit);
  close(rerooted.pairs[0].baseline!, 1);
  failure(rerooted, second, "short", "B");
  const manual = structuredClone(rerooted);
  manual.pairs[0] = corner("B", 1.5, 0.45);
  const changed = updateBaselines(rerooted, manual);
  close(changed.pairs[0].baseline!, 0.55);
  success(changed, second);
});

test("MA3: a ring with only recorded clicks has the same cumulative length guard", () => {
  const raw = shortWallRoom();
  const first = success(raw, { axis: "E", edges: ["A"] }).ring;
  failure(first, { axis: "E", edges: ["C"] }, "short", "B");
  const old = structuredClone(first);
  old.pairs[2].locked = true;
  const relocked = updateBaselines(first, old);
  close(relocked.pairs[1].baseline!, 1);
});

test("MA3: reconnecting the same ends cannot silently reset the short-wall guard", () => {
  const original = shortWallRoom();
  const r = updateBaselines({ ...original, pairs: [] }, original);
  const first = success(r, { axis: "E", edges: ["A"] }).ring;
  const second = { axis: "E", edges: ["C"] };
  const split = updateBaselines(first, toggleGap(first, "B"));
  assert.equal(hasEdge(split, 1), false);
  const restored = updateBaselines(split, toggleGap(split, "B"));
  failure(restored, second, "short", "B");
  close(restored.pairs[1].baseline!, 1);

  const shifted = updateBaselines(first, setStart(first, "C"));
  const open = updateBaselines(shifted, openRing(shifted));
  assert.equal(hasEdge(open, 5), false);
  const restart: Ring = JSON.parse(JSON.stringify(open));
  const closed = updateBaselines(restart, closeRing(restart));
  close(closed.pairs[5].baseline!, 1);
  failure(closed, second, "short", "B");

  const adjusted = structuredClone(split);
  adjusted.pairs[1] = { ...corner("B", 1.5, 0.45), gapAfter: true };
  const edited = updateBaselines(split, adjusted);
  const joined = updateBaselines(edited, toggleGap(edited, "B"));
  close(joined.pairs[1].baseline!, 0.55);
  success(joined, second);
});

test("MA3: a temporary invalid ceiling height cannot reset an unchanged floor edge", () => {
  const original = shortWallRoom();
  const r = updateBaselines({ ...original, pairs: [] }, original);
  const first = success(r, { axis: "E", edges: ["A"] }).ring;
  const top = first.pairs[1].top;
  const pole = updateBaselines(first, reposition(first, "B", "top", { u: top.u, v: 0 }));
  assert.equal(project(pole.pairs[1]), null);
  const corrected = updateBaselines(pole, reposition(pole, "B", "top", top));
  failure(corrected, { axis: "E", edges: ["C"] }, "short", "B");
  close(corrected.pairs[1].baseline!, 1);
});

test("MA6: a corner stays on its ray and keeps both roots for the pixel comparison", () => {
  // The circle with diameter AC has center (5, 3) and crosses the x-axis at 1 and 9.
  const a = { x: 2, z: 7, h: 2 };
  const c = { x: 8, z: -1, h: 2 };
  const at = (x: number) => rightAngles([{ x, z: 0, h: 2.4 }, c, a], 0);
  for (const x of [1.2, 5, 8.9]) {
    assert.deepEqual(at(x), [
      { x: 1, z: 0, h: 2.4 },
      { x: 9, z: 0, h: 2.4 },
    ]);
  }
  assert.deepEqual(at(-1), []);
});
