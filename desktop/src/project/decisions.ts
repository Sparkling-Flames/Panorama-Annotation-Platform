import { isDeepStrictEqual } from "node:util";
import { adjust, compare, wall, type Comparison, type Filter } from "../consensus/index.ts";
import { FORMAT, RELEASE, type Row } from "../contracts.ts";
import { checkOrigins, checkPreviews, checkRing } from "../validation/drawing.ts";
import {
  check,
  counter,
  id,
  participantCode,
  shape,
  text,
  timestamp,
} from "../validation/fields.ts";
import { atReview, frameAtSave, type Decision, type Project, type ReviewPlan } from "./model.ts";
import { rows } from "./rows.ts";
import { methodsByTask } from "./method.ts";
import { teamChanges } from "../consensus/selection.ts";
import { restorations } from "../consensus/restorations.ts";

function checkFilter(all: Row[], taskId: string, filter: Filter) {
  shape(filter, "exposure reason assist assignmentIds targets", "filter");
  const target = all.find((r) => r.task.taskId === taskId)?.task;
  check(target && !target.source, "taskId");
  const sameImage = all.filter((r) => r.task.media.id === target.media.id);
  if (filter.assignmentIds)
    check(
      Array.isArray(filter.assignmentIds) &&
        filter.assignmentIds.every((value) => sameImage.some((r) => r.task.id === value)),
      "assignmentIds",
    );
  if (!filter.targets) return;
  for (const [recordId, choice] of Object.entries(filter.targets)) {
    const row = sameImage.find((r) => r.receipts.some((receipt) => receipt.recordId === recordId));
    check(
      row &&
        !row.task.source &&
        (row.task.taskId === target.taskId ||
          (target.space && row.task.space?.groupId === target.space.groupId)),
      "targets.recordId",
    );
    check(
      choice === "unclear" ||
        choice === "unsuitable" ||
        row.manifest.tasks.some(
          (j) =>
            j.taskId === choice &&
            (choice === row.task.taskId ||
              (j.space && j.space.groupId === row.task.space?.groupId)),
        ),
      "targets.choice",
    );
  }
}

function basisRing({ expert, algorithm, adjusted }: Decision) {
  if (expert.basis === "algorithm") return algorithm.ring;
  if (expert.basis === "adjusted") return adjusted?.ring;
  return algorithm.inputs.find((i) => i.recordId === expert.basis)?.ring;
}

function checkExpert(decision: Decision, mode: "save" | "replay") {
  const { expert, algorithm } = decision;
  shape(expert, "reviewer reason basis reference state restored previews", "expert");
  let inherited;
  if (expert.restored !== undefined) {
    const { recordId, pairId } = shape<NonNullable<ReviewPlan["restored"]>>(
      expert.restored,
      "recordId pairId",
      "restored",
    );
    const c =
      expert.basis === "algorithm"
        ? algorithm
        : expert.basis === "adjusted"
          ? decision.adjusted
          : undefined;
    const option =
      c &&
      restorations(c).find(
        ({ member }) => member.recordId === recordId && member.pair.id === pairId,
      );
    check(expert.state !== "open" && option, "restored");
    inherited = option.ring.pairs[option.after + 1];
    // Older records may describe an insertion later undone. Keep them readable.
    if (mode === "save")
      check(
        expert.reference?.pairs.some((p) => p.id === option.id),
        "restored",
        "恢复的角已移除，请重新选择来源 / Restored corner is absent",
      );
  }
  check(participantCode(expert.reviewer), "reviewer", "请填写复核人代号 / Enter a reviewer code");
  check(text(expert.reason), "reason", "请说明复核依据 / Give a reason");
  if (expert.state === "open") {
    check(!expert.basis && !expert.reference && !expert.previews, "expert");
    return;
  }
  const basis = basisRing(decision);
  check(
    (expert.state === "reference" || expert.state === "final") &&
      basis &&
      expert.reference?.id === basis.id,
    "basis",
    "请选取有效的参考来源 / Select a valid source",
  );
  checkRing(expert.reference, true, true, "reference", algorithm.space, true);
  if (expert.previews !== undefined) {
    check(expert.basis === "algorithm" || expert.basis === "adjusted", "expert.basis");
    const { previews, reference: ring } = expert;
    checkPreviews(
      { ring, previews },
      true,
      "expert",
      undefined,
      algorithm.space,
      !algorithm.space,
      true,
    );
    checkOrigins(ring, previews, inherited);
  }
}

function replayRows(project: Project, frame: Decision["frame"], assetId: string) {
  shape(frame, "taskId packages received choices disabled reported opened", "review.frame");
  for (const key of ["packages", "received", "choices"] as const)
    check(counter(frame[key]) && frame[key] <= project[key].length, "review.frame." + key);
  const snapshot = atReview(project, frame);
  check(isDeepStrictEqual(frameAtSave(snapshot, frame.taskId, assetId), frame), "review.frame");
  return rows(snapshot);
}

// Freeze both successful and unsuccessful computations. A later import, version
// choice or algorithm upgrade must not silently regenerate an earlier decision.
export function decide(project: Project, request: ReviewPlan): Decision {
  const all = rows(project);
  const { taskId, filter, adjustments, inspected, reviewer, reason, basis, reference } = request;
  checkFilter(all, taskId, filter);
  const algorithm = compare(all, taskId, filter);
  const adjusted = adjustments.length ? adjust(algorithm, adjustments) : undefined;
  const decision: Decision = {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    program: RELEASE,
    frame: frameAtSave(project, taskId, algorithm.assetId),
    algorithm,
    adjusted,
    inspected: inspected.map(([a, b]) => wall(adjusted ?? algorithm, a, b)),
    expert: {
      reviewer,
      reason,
      basis,
      reference,
      restored: request.restored,
      previews: request.previews,
      state: request.finalize === true ? "final" : basis ? "reference" : "open",
    },
  };
  checkExpert(decision, "save");
  return decisionData(decision);
}

// Compare the same JSON representation that the project stores (no undefined keys).
function decisionData<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

// Display wording can change between releases. Compare the reason codes, exposure,
// geometry, inputs and support evidence while preserving the original labels on disk.
function facts(c: Comparison) {
  check(
    [...c.inputs, ...c.excluded].every((item) => text(item.reason)) &&
      c.issues.every((issue) => text(issue.zh) && text(issue.en)),
    "review.labels",
    "复核说明缺失或损坏 / Missing or unreadable review labels",
  );
  return decisionData({
    ...c,
    inputs: c.inputs.map(({ reason, ...input }) => input),
    excluded: c.excluded.map(({ reason, ...item }) => item),
    issues: c.issues.map(({ zh, en, ...issue }) => issue),
  });
}

export function checkDecisions(project: Project) {
  if (!project.reviews) return;
  check(Array.isArray(project.reviews), "reviews");
  const ids = new Set<string>();
  for (const d of project.reviews) {
    shape(d, "id at program frame algorithm adjusted inspected expert", "review");
    check(id(d.id) && !ids.has(d.id) && timestamp(d.at) && text(d.program), "review.id");
    ids.add(d.id);
    const all = replayRows(project, d.frame, d.algorithm.assetId);
    const { taskId } = d.frame;
    checkFilter(all, taskId, d.algorithm.filter);
    const base = compare(all, taskId, d.algorithm.filter);
    check(isDeepStrictEqual(facts(base), facts(d.algorithm)), "review.algorithm");
    if (d.adjusted) {
      check(d.adjusted.adjustments?.length, "review.adjustments");
      const replay = adjust(base, d.adjusted.adjustments);
      check(isDeepStrictEqual(facts(replay), facts(d.adjusted)), "review.adjusted");
    }
    for (const w of d.inspected)
      check(isDeepStrictEqual(wall(d.adjusted ?? base, w.a, w.b), w), "review.inspected");
    checkExpert(d, "replay");
  }
}

export function exportFinal(project: Project, reviewId?: string) {
  const d = project.reviews?.find((item) => item.id === reviewId);
  check(
    d?.expert.state === "final" && d.expert.reference,
    "reviewId",
    "请选择专家定稿 / Select a final review",
  );
  const { algorithm: c, expert } = d;
  const asset = project.assets.find((a) => a.id === c.assetId)!;
  const person = c.inputs.find((i) => i.recordId === expert.basis);
  const changes = teamChanges(c, rows(project));
  const reviewed = replayRows(project, d.frame, c.assetId).filter(
    (r) => r.task.taskId === c.taskId,
  );
  return {
    format: "panorama-expert-final",
    version: 1,
    program: RELEASE,
    projectId: project.id,
    reviewId: d.id,
    at: d.at,
    reviewer: expert.reviewer,
    reason: expert.reason,
    image: { id: asset.id, name: asset.name, width: asset.width, height: asset.height },
    taskId: c.taskId,
    annotationMethod: methodsByTask(reviewed).get(c.taskId) ?? "unknown",
    space: c.space,
    policy: c.policy,
    source: {
      kind: person ? "individual" : expert.basis,
      participantId: person?.participantId,
      recordId: person?.recordId,
      revisionId: person?.revisionId,
      edited: !isDeepStrictEqual(expert.reference, basisRing(d)),
      restored: expert.restored,
      expertPreviews: expert.previews,
    },
    inputsChanged: changes.people.length > 0,
    newRecords: changes.newRecords,
    inputCount: c.N,
    coordinates: "equirectangular-normalized-uv",
    ring: expert.reference,
  };
}

export function exportReviews(project: Project) {
  return {
    format: "panorama-structural-reviews",
    version: FORMAT,
    projectId: project.id,
    program: RELEASE,
    reviews: project.reviews ?? [],
  };
}
