import { distance, EPS, type Point3 } from "./projection.ts";

// A right angle at B puts it on the circle with diameter AC. Intersect that
// circle with the original camera ray so the corner stays in its image column.
export function rightAngles(before: Point3[], i: number): Point3[] {
  const n = before.length;
  const b = before[i];
  if (n < 3 || !b) return [];
  const a = before[(i + n - 1) % n];
  const c = before[(i + 1) % n];
  const r = Math.hypot(b.x, b.z);
  if (r <= EPS) return [];
  const x = b.x / r,
    z = b.z / r;
  const mx = (a.x + c.x) / 2,
    mz = (a.z + c.z) / 2;
  const along = x * mx + z * mz;
  const across = Math.abs(x * mz - z * mx);
  const radius = distance(a, c) / 2;
  if (across > radius) return [];
  const offset = Math.sqrt((radius - across) * (radius + across));
  const roots = offset === 0 ? [along] : [along - offset, along + offset];
  return roots
    .filter((t) => t > EPS)
    .map((t) => ({ x: t * x, z: t * z, h: b.h }))
    .filter((p) => distance(a, p) > EPS && distance(c, p) > EPS);
}
