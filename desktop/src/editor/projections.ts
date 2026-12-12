import { ShapeUtils, Vector2 } from "three";
import {
  hasEdge,
  isVirtual,
  project,
  unproject,
  validateRing,
  type Point3,
} from "../geometry/index.ts";
import { CLOSURE_EVIDENCE, type Preview, type Ring, type UV } from "../model.ts";
import { compareFit } from "./fitComparison.ts";
import { unfold } from "./viewport.ts";

export type Wall = { id: string; a: Point3; b: Point3 };

export function surfaces(ring: Ring, overlayFit?: Preview) {
  // Keep the full point order for projection. Only the overlaid strokes and markers are sparse.
  const changes = overlayFit && compareFit(overlayFit);
  const moved = changes && new Set(changes.moves.map((m) => m.id));
  const affected = changes && new Set(changes.walls.filter((w) => w.moved).map((w) => w.id));
  const points = ring.pairs.map(project);
  const issues = validateRing(ring);
  const blocked = new Set(
    issues
      .filter((issue) => issue.code === "camera" || issue.code === "zero")
      .map((issue) => issue.ids[0]),
  );
  const walls: Wall[] = [];
  let closure: Wall | undefined;
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length];
    const id = ring.pairs[i].id;
    if (affected && !affected.has(id)) return;
    if (!a || !b || !hasEdge(ring, i) || blocked.has(id)) return;
    if (isVirtual(ring, i)) closure = { id, a, b };
    else walls.push({ id, a, b });
  });
  // Only valid, explicitly closed polygons have floor and ceiling triangles.
  const faces =
    !changes && issues.length === 0
      ? ShapeUtils.triangulateShape(
          points.map((p) => new Vector2(p!.x, p!.z)),
          [],
        )
      : [];
  return { ring, points, walls, closure, faces, issues, moved };
}

export type Room = ReturnType<typeof surfaces>;

// The two rooms can be drawn in opposite directions. Compare undirected
// segments on the shared floor, without translating either outline.
export function thresholdDifference(left: Room, right: Room) {
  const one = left.ring.closure,
    two = right.ring.closure;
  if (
    !one ||
    !two ||
    one.groupId !== two.groupId ||
    !CLOSURE_EVIDENCE.includes(one.evidence) ||
    !CLOSURE_EVIDENCE.includes(two.evidence) ||
    !left.closure ||
    !right.closure
  )
    return;
  const { a, b } = left.closure,
    { a: c, b: d } = right.closure;
  const dx = b.x - a.x,
    dz = b.z - a.z,
    ex = d.x - c.x,
    ez = d.z - c.z;
  return {
    angle: (Math.atan2(Math.abs(dx * ez - dz * ex), Math.abs(dx * ex + dz * ez)) * 180) / Math.PI,
    midpoint: Math.hypot(a.x + b.x - (c.x + d.x), a.z + b.z - (c.z + d.z)) / 2,
  };
}

export function sampleWall({ a, b }: Wall) {
  const top: UV[] = [],
    bottom: UV[] = [];
  const ra = Math.hypot(a.x, a.z),
    rb = Math.hypot(b.x, b.z);
  const angle = Math.abs(Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z));
  const count = Math.max(6, Math.ceil(angle * 16) * 2);
  for (let i = 0; i <= count; i++) {
    // Equal angular steps keep projections of near and distant corners equally smooth.
    const k = i / count;
    const numerator = ra * Math.sin(k * angle);
    const t = angle < 1e-9 ? k : numerator / (numerator + rb * Math.sin((1 - k) * angle));
    const p = unproject(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, a.h + (b.h - a.h) * t);
    top.push(p.top);
    bottom.push(p.bottom);
  }
  return { top: unfold(top), bottom: unfold(bottom) };
}
