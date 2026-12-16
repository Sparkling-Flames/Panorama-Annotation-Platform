import type { Ring } from "../model.ts";
import { EPS, distance, isVirtual, project, wrap, type Plan } from "./projection.ts";

const quarter = Math.PI / 2;
export const degrees = (angle: number) => (angle * 180) / Math.PI;
export const normalize = (angle: number) => (wrap(angle / quarter + 0.5) - 0.5) * quarter;

// Unsigned distance in radians to the nearer of the two perpendicular axes.
export function wallDeviation(a: Plan, b: Plan, axis: number) {
  return Math.abs(normalize(Math.atan2(b.z - a.z, b.x - a.x) - axis));
}

// All axes differing by 90° are equivalent. Every candidate minimum is the
// weighted mean for one cut through the sorted circular directions. Sweep the
// cuts by adding a quarter-turn to each observation in turn.
export function estimateAxis(points: Plan[], eligible: boolean[]) {
  const observations = points
    .flatMap((p, i) => {
      if (!eligible[i]) return [];
      const q = points[(i + 1) % points.length];
      return [{ a: wrap(Math.atan2(q.z - p.z, q.x - p.x) / quarter) * quarter, w: distance(p, q) }];
    })
    .sort((a, b) => a.a - b.a);
  let weight = 0,
    sum = 0,
    squares = 0;
  for (const { a, w } of observations) {
    weight += w;
    sum += a * w;
    squares += a * a * w;
  }

  let best = Infinity,
    angle = 0,
    tie = false;
  for (const { a, w } of observations) {
    const mean = sum / weight;
    const error = squares / weight - mean * mean;
    if (error < best - 1e-12) {
      best = error;
      angle = normalize(mean);
      tie = false;
    } else if (Math.abs(error - best) <= 1e-12 && Math.abs(normalize(angle - mean)) > EPS) {
      tie = true;
    }
    sum += quarter * w;
    squares += quarter * (2 * a + quarter) * w;
  }
  return tie || !observations.length ? null : angle;
}

// Both the joint view and recorded cross-room fits use the same physical walls.
// The caller supplies a checked, closed room. A tied direction stays unresolved.
export function wallAxis(ring: Ring) {
  return estimateAxis(
    ring.pairs.map((p) => project(p)!),
    ring.pairs.map((_, i) => !isVirtual(ring, i)),
  );
}
