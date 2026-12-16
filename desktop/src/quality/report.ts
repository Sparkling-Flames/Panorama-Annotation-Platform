import type { Revision, Row } from "../contracts.ts";
import { compare, type Comparison, type Input } from "../consensus/index.ts";
import { disputedWalls, hasTurn } from "../consensus/disputes.ts";
import { floorIoU } from "../geometry/floor.ts";
import { project } from "../geometry/projection.ts";
import type { Ring } from "../model.ts";
import { isReplay } from "../project/method.ts";
import type { Project } from "../project/model.ts";
import { initialTargets, peerFilter } from "../project/targets.ts";
import { targetLabel } from "../spaces.ts";
import { median } from "../core/statistics.ts";

const floor = (ring: Ring) => ring.pairs.map((p) => project(p)!);

function timing(revision: Revision, replay: boolean) {
  const sessions = revision.effort.sessions;
  if (replay || !sessions.length) return { clock: "missing" };
  if (sessions.some((s) => s.anomaly)) return { clock: "anomaly" };
  if (sessions.some((s) => s.interrupted)) return { clock: "interrupted" };
  return { clock: "ok", activeMs: sessions.reduce((ms, s) => ms + s.activeMs, 0) };
}

function againstPeers(image: Row[], group: Comparison, input: Input) {
  if (group.N <= group.algorithm.minimumPeople) return { unavailable: "few" };
  const others = compare(image, group.taskId, peerFilter(group, input.recordId));
  if (!others.ring)
    return { unavailable: "no-ring", reason: others.issues[0]?.code, changed: !!group.ring };
  const peerCorners = others.ring.pairs.length;
  const iou = floorIoU(floor(input.ring), floor(others.ring));
  return {
    peerCorners,
    changed: group.ring?.pairs.length !== peerCorners,
    cornerDelta: input.ring.pairs.length - peerCorners,
    iou,
    unavailable: iou === undefined ? "area" : undefined,
  };
}

// Let the file worker check its budget between full and leave-one-out comparisons.
export function* assessImageSteps(image: Row[], reviews?: Project["reviews"]) {
  const byAssignment = new Map(image.map((r) => [r.task.id, r]));
  const groups = [];
  for (const job of initialTargets(image, reviews)) {
    if (groups.length) yield;
    const { taskId, method, purpose, filter } = job;
    const issued = image.filter((r) => r.task.taskId === taskId);
    const group = compare(image, taskId, filter);
    const disputes = disputedWalls(group);
    const people = [];
    for (const input of group.inputs) {
      yield;
      const { participantId, assignmentId, recordId, revisionId, shown, accepted } = input;
      const row = byAssignment.get(assignmentId)!;
      const rev = row.receipts.find((r) => r.recordId === recordId)!.revision;
      people.push({
        participantId,
        assignmentId,
        recordId,
        revisionId,
        corners: input.ring.pairs.length,
        shown,
        accepted,
        blockedFits: rev.blockedFits,
        ...timing(rev, isReplay(row.manifest)),
        ...againstPeers(image, group, input),
      });
    }
    groups.push({
      taskId,
      assetId: group.assetId,
      target: targetLabel(job),
      space: job.space,
      method,
      purpose,
      filter,
      assigned: issued.length,
      returned: issued.filter((r) => r.receipts.length).length,
      corners: group.ring?.pairs.length,
      issue: group.issues[0],
      ambiguous: group.groups.filter((g) => g.ambiguous).length,
      unlinked: disputes.filter((w) => !w.direct.length).length,
      weak: disputes.filter((w) => w.direct.length * 2 < group.N).length,
      split: group.walls.filter((w) => !w.virtual.length && hasTurn(w)).length,
      changed: people.filter((p) => p.changed).length,
      counts: Array.from(
        Map.groupBy(people, (p) => p.corners),
        ([corners, votes]) => ({ corners, people: votes.length }),
      ).sort((a, b) => a.corners - b.corners),
      people,
    });
  }
  return groups;
}

export function assessImage(image: Row[], reviews?: Project["reviews"]) {
  const steps = assessImageSteps(image, reviews);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}
export type QualityGroup = ReturnType<typeof assessImage>[number];

export function summarizePeople(groups: QualityGroup[]) {
  const rows = groups.flatMap(({ people, method, purpose }) =>
    people.map((p) => ({ ...p, method, purpose })),
  );
  const strata = Map.groupBy(rows, (r) => JSON.stringify([r.participantId, r.method, r.purpose]));
  return Array.from(strata.values(), (records) => {
    const { participantId, method, purpose } = records[0];
    const overlap = records.map((r) => r.iou).filter((n) => n !== undefined);
    const times = records.map((r) => r.activeMs).filter((n) => n !== undefined);
    return {
      participantId,
      method,
      purpose,
      eligible: records.length,
      comparable: overlap.length,
      medianIoU: overlap.length ? median(overlap) : undefined,
      timed: times.length,
      medianMs: times.length ? median(times) : undefined,
      shown: records.filter((r) => r.shown).length,
      accepted: records.filter((r) => r.accepted).length,
    };
  });
}
