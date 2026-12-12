import type { Job, Manifest, Revision, Space, SpacePlan } from "./contracts.ts";
import { distance, project } from "./geometry/projection.ts";
import { turn } from "./geometry/validation.ts";
import type { Ring } from "./model.ts";
import { check, id, shape, text } from "./validation/fields.ts";

export function spaceKey(i: number): string {
  return i < 26 ? String.fromCharCode(65 + i) : "S" + (i + 1);
}

function checkTarget(t: SpacePlan["targets"][number], path: string) {
  check(text(t.label) && t.label === t.label.trim(), path + ".label");
  shape(t.anchor, "u v", path + ".anchor");
  const { u, v } = t.anchor;
  check(
    Number.isFinite(u) && u >= 0 && u < 1 && Number.isFinite(v) && v >= 0 && v <= 1,
    path + ".anchor",
    "请在图上标出每个空间 / Mark each space on the image",
  );
}

export function checkSpace(s: Space, path: string) {
  shape(s, "kind groupId key label anchor", path);
  check(id(s.groupId) && id(s.key) && (s.kind === "doorway" || s.kind === "candidate"), path);
  if (s.kind === "doorway") check(s.key === "A" || s.key === "B", path + ".key");
  checkTarget(s, path);
}

export function checkPlan(plan: SpacePlan) {
  shape(plan, "kind targets", "spaces");
  check(
    Array.isArray(plan.targets) &&
      (plan.kind === "doorway"
        ? plan.targets.length === 2
        : plan.kind === "candidate" && plan.targets.length >= 2),
    "spaces",
    "请选择两侧房间或多个候选 / Choose both rooms or multiple scopes",
  );
  const labels = new Set<string>();
  for (const t of plan.targets) {
    shape(t, "label anchor", "space");
    checkTarget(t, "space");
    check(!labels.has(t.label), "space.label", "请给空间起不同的名称 / Use distinct names");
    labels.add(t.label);
  }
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

export function checkGroup(tasks: Job[]) {
  if (!tasks.some((t) => t.space)) return;
  const base = tasks[0];
  if (base.source && tasks.length === 1) return;
  check(
    base.space &&
      tasks.every(
        (t, i) =>
          t.space &&
          !t.source &&
          t.space.kind === base.space!.kind &&
          t.space.key === spaceKey(i) &&
          t.space.groupId === base.space!.groupId &&
          t.media.id === base.media.id &&
          t.target === base.target &&
          t.assist === base.assist &&
          t.purpose === base.purpose &&
          t.instruction === base.instruction,
      ),
    "tasks.space",
    "同组空间须完整、同图且条件一致 / Invalid space group",
  );
  checkPlan(planOf(tasks)!);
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

export function checkRooms(m: Manifest, current: (id: string) => Revision | undefined) {
  if (m.tasks[0].space?.kind !== "doorway" || m.tasks.length !== 2) return;
  const [a, b] = m.tasks.map((t) => current(t.id));
  if (a && b && completeSide(a) && completeSide(b))
    check(
      !sameFloor(a.ring, b.ring),
      "spaces",
      "两室不能共用同一轮廓，请分别绘制 / Identical room footprints. Outline each room separately.",
    );
}
