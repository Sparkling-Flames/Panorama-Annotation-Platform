import type { Wall } from "../../src/consensus/index.ts";
import type { Ring } from "../../src/model.ts";
import { project, unproject, distance, delta, EPS } from "../../src/geometry/projection.ts";
import { checkMotion, measure, imageShift } from "../../src/geometry/displacement.ts";
import { checkStructure, turn, validateRing } from "../../src/geometry/validation.ts";
import type { Observation } from "./evidence.ts";

export type XY = [number, number];
export type Candidate = {
  status: string;
  xy?: XY[];
  heights?: number[];
  shift?: number;
  ground?: number;
  fraction?: number;
};
export const positions = (ring: Ring): XY[] =>
  ring.pairs.map((p) => {
    const { x, z } = project(p)!;
    return [x, z];
  });
const quadrant = Math.PI / 2;
const fold = (a: number) => a - Math.round(a / quadrant) * quadrant;
const rotate = ([x, z]: XY, t: number): XY => [
  Math.cos(t) * x - Math.sin(t) * z,
  Math.sin(t) * x + Math.cos(t) * z,
];
const median = (xs: number[]) => {
  xs.sort((a, b) => a - b);
  return (xs[Math.floor(xs.length / 2)] + xs[Math.floor((xs.length - 1) / 2)]) / 2;
};

function edge(a: XY, b: XY) {
  const x = b[0] - a[0],
    z = b[1] - a[1];
  return { a: Math.atan2(z, x), length: Math.hypot(x, z) };
}

// Fit an undirected orthogonal frame. Equal axes differ by one quarter-turn.
// Downweight long angular tails while keeping both orientation families.
function orientation(edges: ReturnType<typeof edge>[]) {
  let x = 0,
    y = 0;
  for (const { a, length } of edges) {
    x += length * Math.cos(4 * a);
    y += length * Math.sin(4 * a);
  }
  if (Math.hypot(x, y) < EPS) return null;
  let theta = Math.atan2(y, x) / 4;
  for (let k = 0; k < 15; k++) {
    let num = 0,
      den = 0;
    for (const { a, length } of edges) {
      const error = fold(a - theta);
      const w = length * Math.min(1, Math.PI / 60 / Math.max(EPS, Math.abs(error)));
      num += w * error;
      den += w;
    }
    theta += num / den;
    if (Math.abs(num / den) < 1e-12) break;
  }
  return theta;
}

export function describe(ring: Ring) {
  const points = ring.pairs.map((p) => project(p)!);
  const xy = positions(ring);
  const n = points.length;
  const turns = points.map((p, i) => turn(points.at(i - 1)!, p, points[(i + 1) % n]));
  const edges = xy.map((p, i) => edge(p, xy[(i + 1) % n]));
  const theta = orientation(edges);
  // normal=0 shares x, normal=1 shares z in the room frame
  const normal = edges.map((e) => (Math.abs(Math.cos(e.a - (theta ?? 0))) > Math.SQRT1_2 ? 1 : 0));
  const max = Math.max(...edges.map((e) => Math.abs(fold(e.a - (theta ?? 0)))));
  const reason =
    turns.includes(0) || Math.abs(turns.reduce<number>((a, b) => a + b, 0)) !== 4
      ? "topology"
      : theta === null
        ? "axis"
        : max > Math.PI / 12 + EPS
          ? "oblique"
          : normal.some((a, i) => a === normal.at(i - 1))
            ? "topology"
            : max <= EPS
              ? "aligned"
              : null;
  return {
    xy,
    heights: points.map((p) => p.h),
    limits: measure(ring.pairs, points).limits,
    wideLimits: measure(ring.pairs, points, true).limits,
    theta,
    normal,
    reason,
  };
}

// A contributor supplies one signed wall offset only for a direct, physical
// edge. His or her individual room is never turned to align with another one.
export function wallMedian(walls: Wall[], groups: Observation[][]): XY[] | null {
  const byPerson = groups.map(
    (group) =>
      new Map(
        group.map(({ person, final }) => {
          const { x, z } = project(final)!;
          return [person, [x, z] as XY] as const;
        }),
      ),
  );
  const observations = walls.map((wall, i) =>
    wall.direct.map((id) => {
      const a = byPerson[i].get(id)!,
        b = byPerson[(i + 1) % walls.length].get(id)!;
      return { a, b, dir: edge(a, b) };
    }),
  );
  if (observations.some((obs) => !obs.length)) return null;
  const theta = orientation(observations.flatMap((obs) => obs.map((o) => o.dir)));
  if (theta === null) return null;
  const lines = observations.map((obs) => {
    const local = obs.map((o) => [rotate(o.a, -theta), rotate(o.b, -theta)]);
    const normal =
      median(local.map(([a, b]) => Math.abs(a[0] - b[0]) - Math.abs(a[1] - b[1]))) > 0 ? 1 : 0;
    return { normal, d: median(local.map(([a, b]) => (a[normal] + b[normal]) / 2)) };
  });
  if (lines.some((line, i) => line.normal === lines.at(i - 1)!.normal)) return null;
  return lines.map((line, i) => {
    const previous = lines.at(i - 1)!;
    return rotate(line.normal === 0 ? [line.d, previous.d] : [previous.d, line.d], theta);
  });
}

// Exploratory sensitivity only. Keep exact locks and never expand the original budget.
export function agreementCaps(ring: Ring, limits: number[], manual: (number[] | null)[][]) {
  if (manual.some((group) => group.includes(null))) return null;
  return manual.map((group, i) => {
    if (group.length < 3 || limits[i] <= 2) return limits[i];
    const p = ring.pairs[i];
    const radial = group.map((v) => {
      const [u, t, b] = v!;
      return Math.hypot(
        2048 * delta(p.top.u, u),
        1024 * Math.max(Math.abs(p.top.v - t), Math.abs(p.bottom.v - b)),
      );
    });
    return Math.min(limits[i], Math.max(2, median(radial)));
  });
}

// Reconstruct both rays at the frozen corner height. Recheck the actual
// reprojection with exactly the same guards that protect the desktop editor.
export function assess(ring: Ring, xy: XY[], wide = false, caps?: number[]): Candidate {
  const n = ring.pairs.length;
  if (xy.length !== n) return { status: "identity" };
  if (!xy.every((p) => p.length === 2 && p.every(Number.isFinite))) return { status: "bounds" };
  const before = ring.pairs.map((p) => project(p)!);
  const bounds = measure(ring.pairs, before, wide);
  const heights = before.map((p) => p.h);
  const pairs = ring.pairs.map((p, i) => {
    const [x, z] = xy[i];
    if (distance(before[i], { x, z }) <= EPS) return p;
    const uv = unproject(x, z, heights[i]);
    return { ...p, top: { ...p.top, ...uv.top }, bottom: { ...p.bottom, ...uv.bottom } };
  });
  const invalid = validateRing({ ...ring, pairs });
  if (invalid.length) return { status: invalid[0].code };
  const after = pairs.map((p) => project(p)!);
  for (const [i, p] of after.entries()) {
    if ((bounds.limits[i] === 0 || ring.pairs[i].locked) && pairs[i] !== ring.pairs[i])
      return { status: "fixed" };
    const a = after.at(i - 1)!,
      b = after[(i + 1) % n];
    if (
      Math.abs((a.x - p.x) * (b.x - p.x) + (a.z - p.z) * (b.z - p.z)) >
      1e-8 * distance(a, p) * distance(b, p)
    )
      return { status: "not-orthogonal" };
    if (Math.abs(p.h - before[i].h) > 1e-8) return { status: "height" };
  }
  const structure = checkStructure(ring.pairs, before, after, true);
  if (structure.length) return { status: structure[0].code };
  const score = checkMotion(ring, before, pairs, after, bounds);
  if ("code" in score) return { status: score.code };
  if (caps && pairs.some((p, i) => imageShift(ring.pairs[i], p, 2048) > caps[i] + EPS))
    return { status: "agreement" };
  return {
    status: "ok",
    xy: after.map((p) => [p.x, p.z]),
    heights,
    shift: score.maximum / 2,
    ground: Math.max(...after.map((p, i) => distance(p, before[i]))),
    fraction: score.fraction,
  };
}
