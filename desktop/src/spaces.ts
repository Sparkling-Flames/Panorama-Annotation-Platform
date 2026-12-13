import type { Job, Manifest, Revision, Space, SpacePlan } from "./contracts.ts";
import { distance, project } from "./geometry/projection.ts";
import { wallAxis } from "./geometry/axes.ts";
import { turn } from "./geometry/validation.ts";
import type { Ring } from "./model.ts";

export const DOOR_AXIS = "door-axis-1";

export function spaceKey(i: number): string {
  return i < 26 ? String.fromCharCode(65 + i) : "S" + (i + 1);
}

export function planOf(tasks: Job[]): SpacePlan | undefined {
  const first = tasks[0].space;
  if (!first) return;
  return {
    kind: first.kind,
    targets: tasks.map(({ space }) => ({ label: space!.label, anchor: space!.anchor })),
  };
}

export function sameSpace(a?: Space, b?: Space): boolean {
  return !a || !b
    ? a === b
    : a.kind === b.kind &&
        a.groupId === b.groupId &&
        a.key === b.key &&
        a.label === b.label &&
        a.anchor.u === b.anchor.u &&
        a.anchor.v === b.anchor.v;
}

export function targetLabel(job: Job) {
  return job.space ? job.space.key + " · " + job.space.label : job.target;
}

export function missingClosure(ring: Ring, space?: Space) {
  return space?.kind === "doorway" && !ring.closure;
}

export function companionOf(manifest: Manifest, job: Job) {
  if (job.space?.kind === "doorway")
    return manifest.tasks.find((t) => t.id !== job.id && t.space?.groupId === job.space!.groupId);
}

// A cyclic shift, reversed order, or independently named points do not create a second room.
export function sameFloor(a: Ring, b: Ring) {
  const tolerance = 1e-8;
  const corners = (ring: Ring) => {
    const points = ring.pairs.map(project).filter((p) => p !== null);
    const n = points.length;
    if (n !== ring.pairs.length) return [];
    // Drop only straight-through subdivisions in this comparison, including at the seam.
    return points.filter((p, i) => {
      const prev = points[(i + n - 1) % n],
        next = points[(i + 1) % n];
      if (turn(prev, p, next) !== 0) return true;
      const dx = p.x - prev.x,
        dz = p.z - prev.z;
      const ex = next.x - p.x,
        ez = next.z - p.z;
      // A very shallow turn on a long span can still move the corner off the line.
      return (
        dx * ex + dz * ez <= 0 || Math.abs(dx * ez - dz * ex) >= tolerance * distance(prev, next)
      );
    });
  };
  const left = corners(a),
    right = corners(b);
  const n = left.length;
  if (n < 3 || n !== right.length) return false;
  return right.some(
    (p, start) =>
      distance(left[0], p) < tolerance &&
      [1, -1].some((dir) =>
        left.every((q, i) => distance(q, right[(start + dir * i + n) % n]) < tolerance),
      ),
  );
}

export function completeSide(r?: Revision) {
  return r?.actual === "specified" && r.outcome === "complete" && !!r.ring.closure;
}

export function peerAxis(r: Revision | undefined) {
  if (!r || !completeSide(r)) return;
  const angle = wallAxis(r.ring);
  if (angle !== null) return { revisionId: r.id, angle };
}
