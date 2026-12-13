import type { Job, Manifest, Revision, Space, SpacePlan } from "../contracts.ts";
import {
  companionOf,
  completeSide,
  DOOR_AXIS,
  peerAxis,
  planOf,
  sameFloor,
  spaceKey,
} from "../spaces.ts";
import type { Preview } from "../model.ts";
import { check, id, shape, text } from "./fields.ts";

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

export function checkRooms(
  m: Manifest,
  current: (id: string) => Revision | undefined,
  revisions?: (id: string) => Revision[],
) {
  if (revisions && m.tasks[0].space?.kind === "doorway")
    for (const job of m.tasks)
      for (const rev of revisions(job.id)) checkPeerAxes(m, job, rev.previews, revisions);
  if (m.tasks[0].space?.kind !== "doorway" || m.tasks.length !== 2) return;
  const [a, b] = m.tasks.map((t) => current(t.id));
  if (a && b && completeSide(a) && completeSide(b))
    check(
      !sameFloor(a.ring, b.ring),
      "spaces",
      "两室不能共用同一轮廓，请分别绘制 / Identical room footprints. Outline each room separately.",
    );
}

// Check the referenced final, not the other side's current draft or latest revision.
export function checkPeerAxes(
  m: Manifest,
  job: Job,
  previews: Preview[],
  revisions: (id: string) => Revision[],
) {
  for (const { options } of previews) {
    const { peer } = options;
    if (!peer) continue;
    const other = companionOf(m, job);
    check(
      other &&
        m.requires.includes(DOOR_AXIS) &&
        revisions(other.id).some((r) => {
          if (r.id !== peer.revisionId) return false;
          const axis = peerAxis(r);
          return axis && Math.abs(axis.angle - peer.angle) < 1e-9;
        }),
      "peer",
      "请核对同包对侧定稿及主轴 / Invalid peer revision or direction",
    );
  }
}
