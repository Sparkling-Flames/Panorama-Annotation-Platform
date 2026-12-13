import assert from "node:assert/strict";
import { test } from "node:test";
import { compare } from "../../src/consensus/index.ts";
import { project, unproject } from "../../src/geometry/projection.ts";
import { row } from "../../tests/rows.ts";
import { evidence } from "./evidence.ts";
import { agreementCaps, assess, describe, wallMedian, type XY } from "./geometry.ts";

function polygon(points: XY[]) {
  const r = row("a").selected!.revision.ring;
  r.pairs = points.map(([x, z], i) => {
    const { top, bottom } = unproject(x, z, 1.8 + 0.02 * i);
    return {
      id: "p" + i,
      top: { ...top, id: "t" + i, original: top, source: "click" },
      bottom: { ...bottom, id: "b" + i, original: bottom, source: "click" },
    };
  });
  return r;
}

const rotated: XY[] = [
  [-2, -1],
  [2, -1],
  [2, 0.5],
  [1, 0.5],
  [1, 1],
  [-2, 1],
].map(([x, z]) => [0.8 * x - 0.6 * z, 0.6 * x + 0.8 * z]);
const almost: XY[] = [
  [-2, -1],
  [2, -1.01],
  [2.01, 1.01],
  [-2.02, 1],
];

test("AE2 each wall uses direct observers only and recovers a rotated concave plan across the seam", () => {
  const rings = [
    polygon(rotated),
    polygon(rotated),
    polygon(rotated.map(([x, z]) => [x + 0.04, z - 0.01])),
  ];
  const rs = rings.map((ring, i) => {
    const r = row(String(i));
    r.selected!.revision.ring = ring;
    return r;
  });
  const c = compare(rs, "room");
  assert.ok(c.ring);
  const { corners } = evidence(c, rs);
  const fit = wallMedian(c.walls, corners);
  assert.ok(fit);
  fit.forEach(([x, z], i) => assert.ok(Math.hypot(x - rotated[i][0], z - rotated[i][1]) < 1e-8));
  assert.equal(describe(c.ring).reason, "aligned");
  // Each supporter can vote for two end corners without drawing this wall.
  const missing = structuredClone(c.walls);
  missing[0].direct = [];
  assert.equal(wallMedian(missing, corners), null);
});

test("AE2 distinguishes unsupported, protected, oblique and non-rectilinear contours", () => {
  const rs = ["a", "b", "c"].map((p) => row(p));
  const c = compare(rs, "room");
  const pair = c.groups[0].members[0].pair;
  const simulated = new Map(c.inputs.map((m) => [m.recordId, structuredClone(m.ring)]));
  pair.top.source = "assist";
  c.walls[0].direct = [];
  assert.equal(evidence(c, rs, simulated).reason, "no-direct");
  c.walls[0].direct = ["a"];
  pair.locked = true;
  assert.equal(evidence(c, rs, simulated).reason, "locked");
  c.ring!.closure = { groupId: "door", from: c.order.at(-1)!, to: c.order[0], evidence: "visible" };
  assert.equal(evidence(c, rs, simulated).reason, "space");
  assert.equal(
    describe(
      polygon([
        [-2, -1],
        [2, -1],
        [2, 1],
        [1, 2],
        [-2, 2],
      ]),
    ).reason,
    "topology",
  );
  assert.equal(
    describe(
      polygon([
        [-2, -1],
        [2, -1],
        [2, 1],
        [-1, 1],
      ]),
    ).reason,
    "oblique",
  );
});

test("AE2 candidates must be orthogonal and keep all vertices, per-corner heights and both motion budgets", () => {
  const r = polygon(almost);
  const corrected: XY[] = [
    [-2, -1],
    [2, -1],
    [2, 1],
    [-2, 1],
  ];
  const input = structuredClone(r);
  const a = assess(r, corrected);
  assert.equal(a.status, "ok");
  assert.ok(a.shift! > 0 && a.shift! < 3);
  assert.deepEqual(r, input);
  assert.equal(assess(r, almost).status, "not-orthogonal");
  assert.equal(assess(r, corrected.slice(1)).status, "identity");
  assert.equal(
    assess(
      r,
      corrected.map(([x, z]) => [x + 0.3, z]),
    ).status,
    "depth",
  );
  assert.equal(
    assess(
      r,
      corrected.map(([x, z]) => [x + 0.05, z]),
    ).status,
    "shift",
  );
  assert.equal(
    assess(
      polygon(corrected),
      corrected.map(([x, z]) => [x + 0.001, z]),
    ).status,
    "fixed",
  );
  assert.deepEqual(
    a.heights,
    r.pairs.map((p) => project(p)!.h),
  );
});

test("AE2 a subpixel shortcut cannot flatten a tiny return", () => {
  const a: XY[] = [
    [-2, -1],
    [2, -1.002],
    [2.001, 0.97],
    [1.98, 0.971],
    [1.981, 1],
    [-2, 1.001],
  ];
  const b: XY[] = [
    [-2, -1],
    [2, -1],
    [2, 0.97],
    [1.996, 0.97],
    [1.996, 1],
    [-2, 1],
  ];
  assert.equal(assess(polygon(a), b).status, "short");
});

test("AE2 tighter caps are based on agreement of paired manual endpoints around M0", () => {
  const r = polygon(almost);
  const input = r.pairs.map((p) => [p.top.u, p.top.v, p.bottom.v]);
  input[0][0] = 0.0002;
  r.pairs[0].top.u = r.pairs[0].bottom.u = 0.0002;
  const votes = input.map(([u, t, b]) => [
    [u, t, b],
    [u, t, b],
    [u, t, b],
  ]);
  votes[0][0][0] = 0.9999;
  votes[0][1][2] += 3 / 1024;
  votes[0][2][0] += 0.1;
  votes[1].pop();
  votes[2][2][1] += 0.12;
  assert.deepEqual(agreementCaps(r, [5, 6, 7, 0], votes), [3, 6, 2, 0]);
  votes[0][1][0] += 0.1;
  assert.deepEqual(agreementCaps(r, [5, 6, 7, 0], votes), [5, 6, 2, 0]);
  assert.equal(agreementCaps(r, [5, 6, 7, 0], [[null], ...votes.slice(1)]), null);
  const b: XY[] = [
    [-2, -1],
    [2, -1],
    [2, 1],
    [-2, 1],
  ];
  assert.equal(assess(polygon(almost), b, false, [0.001, 0.001, 0.001, 0.001]).status, "agreement");
});
