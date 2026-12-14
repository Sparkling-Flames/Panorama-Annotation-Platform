import { FORMAT, INTERACTION, type Job, type Receipt, type Row } from "../contracts.ts";
import { validateRing } from "../geometry/index.ts";
import { methodsByTask, methodOf, previewUsage, type Method } from "../project/method.ts";
import { hasExposure } from "../project/rows.ts";
import { missingClosure, sameSpace, sameFloor } from "../spaces.ts";
import { check, text } from "../validation/fields.ts";
import type { Comparison, Exclusion, Exposure, Filter, Input } from "./types.ts";

// Follow only the chosen branch, including the exact chosen record for an ID collision.
function firstRecord(row: Row): Receipt | undefined {
  if (row.status !== "received") return;
  let record = row.selected;
  if (!record?.revision.parentId) return record;
  const versions = Map.groupBy(row.receipts, (r) => r.revision.id);
  const seen = new Set<string>();
  while (record.revision.parentId) {
    const parents = versions.get(record.revision.parentId);
    if (parents?.length !== 1 || seen.has(record.recordId)) return;
    seen.add(record.recordId);
    record = parents[0];
  }
  return record;
}

const reasons = {
  disabled: "分配已停用 / Disabled assignment",
  conflict: "版本仍待核实 / Unresolved versions",
  pending: "尚未收到首版定稿 / No first submission",
  feedback: "返工分配 / Feedback assignment",
  purpose: "用途不同 / Different purpose",
  condition: "辅助条件不同 / Different assistance condition",
  task: "任务定义或空间不同 / Different task or space",
  version: "版本不兼容 / Incompatible version",
  unknown: "既往发放，接触未知 / Prior issue, exposure unknown",
  repeat: "重复接触 / Prior work or feedback viewed",
  independent: "首次接触 / Independent first exposure",
  unclear: "实际目标不清 / Unclassified space",
  other: "自报与指定空间不同，待核对 / Reported space differs from assignment",
  unsuitable: "不适用 / Unsuitable",
  oos: "首版报告 OOS / First submission reported out of scope",
  doorway: "首版报告门洞交界 / First submission reported a doorway",
  partial: "首版仅部分完成 / Partial first submission",
  unable: "首版无法绘制 / Unable to draw at first submission",
  geometry: "首版几何无效 / Invalid initial geometry",
  closure: "封口未确认或空间不符 / Unconfirmed or incompatible opening",
  assist: "建议使用情况不符 / Assistance history outside filter",
  filter: "未选择此分配 / Assignment not selected",
  identical: "两侧首稿轮廓相同，请核对目标 / Identical first outlines across both rooms",
  duplicate: "同人存在多份可选首稿，请指定一份 / Select one first submission per person",
};

function sameTarget(task: Job, target: Job, expertTarget?: string) {
  if (task.instruction !== target.instruction || task.target !== target.target) return false;
  if (expertTarget && expertTarget !== target.taskId) return false;
  if (task.taskId !== target.taskId) {
    // An explicit classification may reassign a reply within its original group only.
    return (
      !!expertTarget &&
      !!task.space &&
      task.space.groupId === target.space?.groupId &&
      task.space.kind === target.space.kind
    );
  }
  return sameSpace(task.space, target.space);
}

// Two replies classified to the same side are alternatives for that side.
// Only a footprint used for two distinct rooms can impersonate a doorway pair.
function identicalRooms(packet: Row[], filter: Filter) {
  if (packet.length !== 2 || packet[0].task.space?.kind !== "doorway") return false;
  const [a, b] = packet.map((row) => {
    const record = firstRecord(row);
    if (
      !record ||
      record.revision.outcome !== "complete" ||
      record.revision.actual === "unsuitable"
    )
      return;
    const taskId =
      filter.targets?.[record.recordId] ??
      (record.revision.actual === "specified" ? row.task.taskId : undefined);
    if (!taskId || taskId === "unclear" || taskId === "unsuitable") return;
    return { taskId, ring: record.revision.ring };
  });
  return !!a && !!b && a.taskId !== b.taskId && sameFloor(a.ring, b.ring);
}

function candidate(
  row: Row,
  target: Job,
  prior: Row[],
  filter: Filter,
  identical: boolean,
  method: Method,
): Input | Exclusion {
  const { task, manifest, status, reported, feedbackOpenedAt } = row;
  const { participantId, batchId, packageId } = manifest;
  const exposure: Exposure = !prior.length
    ? "independent"
    : prior.some(hasExposure)
      ? "repeat"
      : "unknown";
  const record = firstRecord(row);
  const rev = record?.revision;
  const expertTarget = record && filter.targets?.[record.recordId];
  const info = {
    participantId,
    batchId,
    packageId,
    assignmentId: task.id,
    taskId: task.taskId,
    exposure,
    reported,
    feedbackOpenedAt,
    priorAssignmentIds: prior.map((r) => r.task.id),
    status,
    selectedRecordId: row.selected?.recordId,
    recordIds: row.receipts.map((r) => r.recordId).sort(),
    recordId: record?.recordId,
    revisionId: rev?.id,
    actual: rev?.actual,
    actualSpaceKey: rev?.actualSpaceKey,
    outcome: rev?.outcome,
    expertTarget,
  };
  const exclude = (code: keyof typeof reasons): Exclusion => ({
    ...info,
    code,
    reason: reasons[code],
  });

  if (task.source) return exclude("feedback");
  if (task.purpose !== target.purpose) return exclude("purpose");
  if (task.assist !== target.assist) return exclude("condition");
  if (expertTarget === "unclear" || expertTarget === "unsuitable") return exclude(expertTarget);
  if (!expertTarget && rev?.actual === "other") return exclude("other");
  if (!sameTarget(task, target, expertTarget)) return exclude("task");
  if (status === "disabled" || status === "conflict") return exclude(status);
  if (!record || !rev) return exclude(status === "received" ? "conflict" : "pending");
  if (manifest.version !== FORMAT || rev.interaction !== INTERACTION) return exclude("version");
  if (rev.report) return exclude(rev.report.kind);
  // Identifying the room does not establish that its geometry fits the model.
  if (rev.actual === "unsuitable" || (!expertTarget && rev.actual === "unclear"))
    return exclude(rev.actual);
  if (rev.outcome !== "complete") return exclude(rev.outcome);
  if (method === "unknown" || method === "oos" || methodOf(row) !== method)
    return exclude("condition");
  if (identical) return exclude("identical");
  if (exposure !== (filter.exposure ?? "independent")) return exclude(exposure);
  if (filter.assignmentIds && !filter.assignmentIds.includes(task.id)) return exclude("filter");
  const { shown, accepted } = previewUsage(rev.previews);
  if (
    (filter.assist === "shown" && !shown) ||
    (filter.assist === "unseen" && shown) ||
    (filter.assist === "accepted" && !accepted)
  )
    return exclude("assist");
  const { ring } = rev;
  if (
    missingClosure(ring, task.space) ||
    (ring.closure && ring.closure.groupId !== task.space?.groupId)
  )
    return exclude("closure");
  if (validateRing(ring).length) return exclude("geometry");
  return {
    ...info,
    recordId: record.recordId,
    revisionId: rev.id,
    interaction: rev.interaction,
    program: rev.program,
    shown,
    accepted,
    ring,
    reason: reasons[exposure],
  };
}

// rows(project) is in issue order. Receipt order and participant clocks are irrelevant.
export function selectTeam(rows: Row[], taskId: string, filter: Filter) {
  const seed = rows.find((r) => r.task.taskId === taskId && !r.task.source);
  if (!seed) throw new Error("请选择首发任务 / Select an initial task");
  check(
    filter.exposure === undefined || ["independent", "repeat", "unknown"].includes(filter.exposure),
    "filter.exposure",
  );
  check(
    filter.assist === undefined || ["all", "unseen", "shown", "accepted"].includes(filter.assist),
    "filter.assist",
  );
  check(
    filter.assignmentIds === undefined ||
      (Array.isArray(filter.assignmentIds) && filter.assignmentIds.every(text)),
    "filter.assignmentIds",
  );
  if (filter.exposure && filter.exposure !== "independent" && !text(filter.reason))
    throw new Error("请说明另行比较的理由 / Explain the separate comparison");
  const {
    task,
    manifest: { projectId },
  } = seed;
  const {
    target,
    purpose,
    assist,
    instruction,
    space,
    media: { id: assetId },
  } = task;
  const image = rows.filter(
    (r) => r.manifest.projectId === projectId && r.task.media.id === assetId,
  );
  if (filter.targets !== undefined) {
    const { targets } = filter;
    check(
      targets &&
        typeof targets === "object" &&
        !Array.isArray(targets) &&
        Object.values(targets).every(text),
      "filter.targets",
    );
    const records = new Set(image.flatMap((r) => r.receipts.map((v) => v.recordId)));
    filter = {
      ...filter,
      targets: Object.fromEntries(Object.entries(targets).filter(([id]) => records.has(id))),
    };
  }
  const people = Map.groupBy(image, (r) => r.manifest.participantId);
  const method = methodsByTask(image).get(taskId)!;
  const inputs: Input[] = [],
    excluded: Exclusion[] = [];
  for (const person of [...people.keys()].sort()) {
    const candidates: Input[] = [],
      prior: Row[] = [];
    for (const packet of Map.groupBy(people.get(person)!, (r) => r.manifest.packageId).values()) {
      const identical = identicalRooms(packet, filter);
      for (const row of packet) {
        const item = candidate(row, task, prior, filter, identical, method);
        if ("code" in item) excluded.push(item);
        else candidates.push(item);
      }
      prior.push(...packet);
    }
    if (candidates.length === 1) inputs.push(candidates[0]);
    else
      for (const { ring, ...info } of candidates)
        excluded.push({ ...info, code: "duplicate", reason: reasons.duplicate });
  }
  return structuredClone({
    projectId,
    taskId,
    assetId,
    policy: { target, purpose, assist, instruction },
    space,
    filter,
    N: inputs.length,
    inputs,
    excluded,
  });
}

// A new draft report or a branch decision can change eligibility without a new record.
// Re-run the inexpensive eligibility checks, never the matching algorithm, for this notice.
export function teamChanges(saved: Comparison, rows: Row[]) {
  const before = new Map([...saved.inputs, ...saved.excluded].map((i) => [i.assignmentId, i]));
  const current = selectTeam(rows, saved.taskId, saved.filter);
  const people = new Set<string>();
  const changes = new Map<string, Input | Exclusion>();
  let newRecords = 0;
  for (const item of [...current.inputs, ...current.excluded]) {
    const old = before.get(item.assignmentId);
    const added = item.recordIds.length - (old?.recordIds.length ?? 0);
    newRecords += added;
    if (
      !old ||
      added ||
      old.reported !== item.reported ||
      old.feedbackOpenedAt !== item.feedbackOpenedAt ||
      old.selectedRecordId !== item.selectedRecordId ||
      old.status !== item.status ||
      ("code" in old ? old.code : null) !== ("code" in item ? item.code : null) ||
      old.recordId !== item.recordId ||
      old.exposure !== item.exposure
    ) {
      changes.set(item.assignmentId, item);
      people.add(item.participantId);
    }
  }
  return { currentN: current.N, newRecords, people: [...people].sort(), changes };
}
