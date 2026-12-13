import { ShapeUtils, Vector2 } from "three";
import type { Plan } from "./projection.ts";

export function floorFaces(points: Plan[]) {
  return ShapeUtils.triangulateShape(
    points.map((p) => new Vector2(p.x, p.z)),
    [],
  );
}

const cross = (a: Plan, b: Plan, p: Plan) => (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);

function area(points: Plan[]) {
  let sum = 0;
  for (let i = 2; i < points.length; i++) sum += cross(points[0], points[i - 1], points[i]);
  return Math.abs(sum) / 2;
}

// Clip one convex triangle against the three inward half-planes of the other.
function intersection(subject: Plan[], mask: Plan[]) {
  const sign = Math.sign(cross(mask[0], mask[1], mask[2]));
  if (!sign) return 0;
  for (let i = 0; i < 3; i++) {
    const side = (p: Plan) => sign * cross(mask[i], mask[(i + 1) % 3], p);
    const clipped: Plan[] = [];
    let a = subject.at(-1)!;
    let da = side(a);
    for (const b of subject) {
      const db = side(b);
      if (da * db < 0) {
        const t = da / (da - db);
        clipped.push({ x: a.x + t * (b.x - a.x), z: a.z + t * (b.z - a.z) });
      }
      if (db >= 0) clipped.push(b);
      a = b;
      da = db;
    }
    if (clipped.length < 3) return 0;
    subject = clipped;
  }
  return area(subject);
}

// The caller supplies validated simple rings in the same camera coordinates.
export function floorIoU(a: Plan[], b: Plan[]) {
  const left = area(a),
    right = area(b);
  const triangles = (p: Plan[]) => floorFaces(p).map((face) => face.map((i) => p[i]));
  const first = triangles(a),
    second = triangles(b);
  const total = (faces: Plan[][]) => faces.reduce((sum, f) => sum + area(f), 0);
  if (
    !left ||
    !right ||
    Math.abs(total(first) - left) > left * 1e-8 ||
    Math.abs(total(second) - right) > right * 1e-8
  )
    return;
  let overlap = 0;
  for (const f of first) for (const g of second) overlap += intersection(f, g);
  overlap = Math.min(overlap, left, right);
  return overlap / (left + right - overlap);
}
