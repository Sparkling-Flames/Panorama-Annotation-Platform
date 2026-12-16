// Use only exported UVs. Do not share projection, axis or fit code with the application.
import assert from "node:assert/strict";

export function corner({ top, bottom }) {
  const a = 2 * Math.PI * top.u,
    b = 2 * Math.PI * bottom.u;
  const bearing = Math.atan2(Math.sin(a) + Math.sin(b), Math.cos(a) + Math.cos(b));
  const r = Math.tan(Math.PI * (1 - bottom.v));
  assert.ok(r > 0 && Number.isFinite(r));
  return {
    x: r * Math.cos(bearing),
    z: r * Math.sin(bearing),
    h: 1 + r / Math.tan(Math.PI * top.v),
  };
}

function near(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) < 1e-7, label + " · " + actual + " / " + expected);
}

// First fits on hand-drawn, closed rings with no virtual edges.
export function checkStructure(input, result) {
  assert.deepEqual(
    result.pairs.map((p) => p.id),
    input.pairs.map((p) => p.id),
  );
  function edges(ring) {
    const points = ring.pairs.map(corner);
    return points.map((a, i) => {
      const b = points[(i + 1) % points.length];
      return [b.x - a.x, b.z - a.z];
    });
  }
  const before = edges(input),
    after = edges(result);
  const turn = (edges, i) => {
    const [x, z] = edges[i],
      [u, v] = edges[(i + 1) % edges.length];
    return Math.sign(x * v - z * u);
  };
  for (const [i, e] of before.entries()) {
    assert.ok(Math.hypot(...after[i]) + 1e-8 >= 0.75 * Math.hypot(...e), "短墙过度缩短 " + i);
    assert.equal(turn(after, i), turn(before, i), "凹凸方向变化 " + i);
  }
}

// These exercises use convex four-wall rooms without openings.
export function checkRoom(fit, level, ring) {
  const before = fit.input.pairs,
    after = fit.output.pairs;
  assert.equal(before.length, 4);
  assert.equal(ring.closed, true);
  checkStructure(fit.input, fit.output);
  assert.deepEqual(
    ring.pairs.map((p) => p.id),
    before.map((p) => p.id),
  );
  const points = after.map(corner);
  for (const [i, p] of points.entries()) {
    const l = points[(i + 3) % 4],
      r = points[(i + 1) % 4];
    const dot = (l.x - p.x) * (r.x - p.x) + (l.z - p.z) * (r.z - p.z);
    near(
      dot / (Math.hypot(l.x - p.x, l.z - p.z) * Math.hypot(r.x - p.x, r.z - p.z)),
      0,
      "非直角 C" + (i + 1),
    );
    near(p.h, corner(before[i]).h, "仅规整时层高变化 C" + (i + 1));
    const q = corner(ring.pairs[i]);
    near(q.x, p.x, "墙脚 X");
    near(q.z, p.z, "墙脚 Z");
    near(q.h, level ? level.options.level.height : p.h, "导出层高 C" + (i + 1));
  }
}
