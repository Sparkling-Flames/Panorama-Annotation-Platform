import type { Pair, Ring, UV } from "../model.ts";

export type Point3 = { x: number; z: number; h: number };
export type Plan = Pick<Point3, "x" | "z">;

// Tolerances in normalized panorama, relative angle and camera height units.
export const EPS = 1e-9;
const TAU = 2 * Math.PI;

export function wrap(u: number) {
  const t = u - Math.floor(u);
  return t === 1 ? 0 : t;
}

export function delta(a: number, b: number) {
  return wrap(b - a + 0.5) - 0.5;
}

function valid(p: UV) {
  return p.u >= 0 && p.u < 1 && p.v > EPS && p.v < 1 - EPS;
}

// A ceiling height can be temporarily invalid while the floor position stays fixed.
function floorPlan({ top, bottom }: Pair) {
  if (!(top.u >= 0 && top.u < 1) || !valid(bottom) || bottom.v <= 0.5 + EPS) return null;
  const offset = delta(top.u, bottom.u);
  if (Math.abs(offset) >= 0.5 - EPS) return null;

  // Both observations define one vertical corner. Never overwrite the two clicks.
  const theta = TAU * (wrap(top.u + offset / 2) - 0.5);
  const r = 1 / Math.tan(Math.PI * (bottom.v - 0.5));
  return { x: r * Math.sin(theta), z: -r * Math.cos(theta), r };
}

export function project(pair: Pair): Point3 | null {
  if (!valid(pair.top)) return null;
  const floor = floorPlan(pair);
  if (!floor) return null;
  const h = 1 + floor.r * Math.tan(Math.PI * (0.5 - pair.top.v));
  if (!(h > EPS)) return null;
  return { x: floor.x, z: floor.z, h };
}

export function unproject(x: number, z: number, h: number): { top: UV; bottom: UV } {
  const r = Math.hypot(x, z);
  const u = wrap(0.5 + Math.atan2(x, -z) / TAU);
  return {
    top: { u, v: 0.5 - Math.atan2(h - 1, r) / Math.PI },
    bottom: { u, v: 0.5 + Math.atan2(1, r) / Math.PI },
  };
}

export function hasEdge(ring: Ring, i: number) {
  const { pairs, closed } = ring;
  if (!pairs[i] || pairs[i].gapAfter || pairs.length < 2) return false;
  if (i + 1 < pairs.length) return true;
  return pairs.length >= 3 && (closed || pairs.some((p) => p.gapAfter));
}

// A closure is an edge for polygon topology, never a physical wall.
export function isVirtual(ring: Ring, i: number): boolean {
  const { pairs, closure } = ring;
  return (
    !!closure &&
    hasEdge(ring, i) &&
    pairs[i].id === closure.from &&
    pairs[(i + 1) % pairs.length].id === closure.to
  );
}

export function protectedPair(ring: Ring, id: string): boolean {
  return (
    ring.closure?.from === id ||
    ring.closure?.to === id ||
    !!ring.pairs.find((p) => p.id === id)?.locked
  );
}

export function distance(a: Plan, b: Plan) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

// A ring made directly from clicks need not carry explicit edge lengths. When
// reopening one, recover the pre-assistance length instead of ratcheting it down.
export function baselineFor(a: Pair, b: Pair) {
  if (a.baseline !== undefined) return a.baseline;
  const observation = (p: Pair) =>
    floorPlan({
      ...p,
      top: p.top.source === "assist" ? { ...p.top, ...p.top.original } : p.top,
      bottom: p.bottom.source === "assist" ? { ...p.bottom, ...p.bottom.original } : p.bottom,
    });
  const left = observation(a),
    right = observation(b);
  return left && right ? distance(left, right) : undefined;
}

// A gap hides a wall but does not redraw its endpoints. Keep the last physical
// length while they remain adjacent and stationary, even across a restart.
export function updateBaselines(before: Ring, after: Ring): Ring {
  const old = new Map(before.pairs.map((pair, i) => [pair.id, i]));
  const current = after.pairs.map(floorPlan);
  const previous = before.pairs.map(floorPlan);
  const pairs = after.pairs.map((p, i) => {
    const j = (i + 1) % after.pairs.length;
    const a = current[i],
      b = current[j];
    let baseline: number | undefined;
    if (a && b && (after.pairs.length >= 3 || i === 0) && distance(a, b) > EPS) {
      if (hasEdge(after, i)) baseline = distance(a, b);
      const s = old.get(p.id),
        t = old.get(after.pairs[j].id);
      if (before.id === after.id && s !== undefined && t !== undefined) {
        const left = previous[s],
          right = previous[t];
        const n = before.pairs.length;
        const forward = n === 2 ? s === 0 : (s + 1) % n === t;
        const [start, end] = forward ? [s, t] : [t, s];
        if (
          left &&
          right &&
          (start + 1) % n === end &&
          (hasEdge(before, start) || before.pairs[start].baseline !== undefined) &&
          distance(a, left) <= EPS &&
          distance(b, right) <= EPS
        ) {
          baseline = baselineFor(before.pairs[start], before.pairs[end]) || baseline;
        }
      }
    }
    if (p.baseline === baseline) return p;
    const revised = { ...p };
    if (baseline === undefined) delete revised.baseline;
    else revised.baseline = baseline;
    return revised;
  });
  return { ...after, pairs };
}
