import { floorFaces } from "../geometry/floor.ts";
import type { Space } from "../contracts.ts";
import { missingClosure } from "../spaces.ts";
import {
  hasEdge,
  isVirtual,
  project,
  unproject,
  validateRing,
  type Point3,
} from "../geometry/index.ts";
import { CLOSURE_EVIDENCE, type Preview, type Ring, type UV } from "../model.ts";
import { normalize, wallAxis } from "../geometry/axes.ts";
import { distance, EPS } from "../geometry/projection.ts";
import { turn } from "../geometry/validation.ts";
import { compareFit, degrees } from "./fitComparison.ts";
import { unfold } from "./viewport.ts";

type Wall = { id: string; a: Point3; b: Point3 };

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
  const faces = !changes && !issues.length ? floorFaces(points as Point3[]) : [];
  return { ring, points, walls, closure, faces, issues, moved };
}

export type Room = ReturnType<typeof surfaces>;

// The first two doorway marks locate jambs. Until confirmed, draw neither a wall nor an opening.
export function drawingSurfaces(ring: Ring, space?: Space): Room {
  const room = surfaces(ring);
  if (ring.pairs.length === 2 && missingClosure(ring, space)) {
    room.walls = [];
    room.issues = room.issues.filter((issue) => issue.code !== "camera");
  }
  return room;
}

// The two rooms can be drawn in opposite directions. Compare undirected
// segments on the shared floor, without translating either outline.
export function thresholdDifference(left: Room, right: Room, proposed?: Ring) {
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
  const widths = [distance(a, b), distance(c, d)];
  const [w, v] = widths;
  const dot = (dx * ex + dz * ez) / (w * v);
  const cross = Math.abs(dx * ez - dz * ex) / (w * v);
  // The two costs (sum of squared endpoint distances) differ by twice the dot product.
  const reversed = Math.abs(dot) <= EPS ? undefined : dot < 0;
  const sign = reversed ? -1 : 1;
  const mx = (a.x + b.x - c.x - d.x) / 2,
    mz = (a.z + b.z - c.z - d.z) / 2;
  const tx = dx / w + (sign * ex) / v,
    tz = dz / w + (sign * ez) / v;
  const length = Math.hypot(tx, tz);
  const slide = Math.abs(mx * tx + mz * tz) / length;
  const gap = Math.abs(mx * tz - mz * tx) / length;
  const crossing = turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;
  // Each half-width projects by cos(angle / 2) = length / 2 on the bisector.
  const apart = slide >= ((w + v) * length) / 4 - EPS;
  const relation = crossing
    ? "crossing"
    : reversed === undefined
      ? "ambiguous"
      : apart
        ? "apart"
        : cross <= EPS
          ? "parallel"
          : "skew";
  const axisA = left.issues.length ? null : wallAxis(left.ring);
  const axisB = right.issues.length ? null : wallAxis(right.ring);
  const axisAfter = proposed ? wallAxis(proposed) : null;
  const index = (room: Room, id: string) => room.ring.pairs.findIndex((p) => p.id === id) + 1;
  const matches =
    reversed === undefined || apart
      ? []
      : [
          {
            p: a,
            q: reversed ? d : c,
            i: index(left, one.from),
            j: index(right, reversed ? two.to : two.from),
          },
          {
            p: b,
            q: reversed ? c : d,
            i: index(left, one.to),
            j: index(right, reversed ? two.from : two.to),
          },
        ];
  return {
    widths,
    matches,
    reversed,
    relation,
    angle: degrees(Math.atan2(cross, Math.abs(dot))),
    midpoint: Math.hypot(mx, mz),
    slide: reversed === undefined ? undefined : slide,
    gap: relation === "parallel" ? gap : undefined,
    after:
      axisAfter === null || axisB === null
        ? undefined
        : degrees(Math.abs(normalize(axisAfter - axisB))),
    axes:
      axisA === null || axisB === null ? undefined : degrees(Math.abs(normalize(axisA - axisB))),
  };
}
export type Threshold = NonNullable<ReturnType<typeof thresholdDifference>>;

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
