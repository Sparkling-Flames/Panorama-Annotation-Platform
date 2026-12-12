import { ShapeUtils, Vector2 } from "three";
import { hasEdge, project, unproject, validateRing, type Point3 } from "../geometry/index.ts";
import type { Ring, UV } from "../model.ts";
import { unfold } from "./viewport.ts";

export type Wall = { id: string; a: Point3; b: Point3 };

export function surfaces(ring: Ring) {
  const points = ring.pairs.map(project);
  const issues = validateRing(ring);
  const blocked = new Set(
    issues
      .filter((issue) => issue.code === "camera" || issue.code === "zero")
      .map((issue) => issue.ids[0]),
  );
  const walls: Wall[] = [];
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length];
    const id = ring.pairs[i].id;
    if (a && b && hasEdge(ring, i) && !blocked.has(id)) walls.push({ id, a, b });
  });
  // Only valid, explicitly closed polygons have floor and ceiling triangles.
  const faces =
    issues.length === 0
      ? ShapeUtils.triangulateShape(
          points.map((p) => new Vector2(p!.x, p!.z)),
          [],
        )
      : [];
  return { ring, points, walls, faces, issues };
}

export type Room = ReturnType<typeof surfaces>;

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
