import type { Job, Manifest, Project, Receipt, ResponseItem } from "../contracts.ts";
import { checkRooms } from "../spaces.ts";

export type Row = {
  manifest: Manifest;
  task: Job;
  receipts: Receipt[];
  selected?: Receipt;
  reported?: ResponseItem["state"];
  feedbackOpenedAt?: string;
  status: "pending" | "reported" | "received" | "conflict" | "disabled";
  reason?: string;
};
type Choice = Project["choices"][number];

export function groupBy<T, K>(records: T[], key: (record: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const record of records) {
    const value = key(record);
    const list = groups.get(value);
    if (list) list.push(record);
    else groups.set(value, [record]);
  }
  return groups;
}

const missing = "缺少父版本 / Missing parent";
const ambiguous = "同号异稿的后继无法确定父版 / Ambiguous parent";
const collision = "同一版本标识对应不同内容 / Revision ID collision";
const fork = "同一分配出现多个首答或后继 / Conflicting branches";
const cycle = "版本引用形成环 / Revision cycle";
const conflict = (reason: string) => ({ status: "conflict" as const, reason });

// Follow IDs, never timestamps or the position of an incoming file. A saved decision
// applies to the exact records it covered, plus an unambiguous continuation only.
function selection(
  receipts: Receipt[],
  choice?: Choice,
): Pick<Row, "status" | "reason" | "selected"> {
  const versions = groupBy(receipts, (r) => r.revision.id);
  const children = groupBy(receipts, (r) => r.revision.parentId);
  let unresolved: string | undefined;
  for (const parentId of children.keys()) {
    if (parentId === null) continue;
    const parents = versions.get(parentId);
    if (!parents || parents.length > 1) {
      unresolved = parents ? ambiguous : missing;
      break;
    }
  }
  if (!choice && versions.size !== receipts.length) return conflict(collision);
  const known = new Set(choice?.knownRecordIds ?? []);
  let selected = choice && receipts.find((r) => r.recordId === choice.recordId);
  if (choice && !selected) return conflict(missing);
  let remaining = selected
    ? receipts.filter((r) => !known.has(r.recordId)).length
    : receipts.length;
  if (unresolved) {
    // A person may explicitly select a known original, never a record whose own
    // ancestors are uncertain. Keep the whole assignment flagged for follow-up.
    if (!selected || remaining) return conflict(unresolved);
    let cursor = selected;
    const seen = new Set<string>();
    while (cursor.revision.parentId) {
      if (seen.has(cursor.recordId)) return conflict(cycle);
      seen.add(cursor.recordId);
      const parents = versions.get(cursor.revision.parentId);
      if (!parents || parents.length !== 1) return conflict(parents ? ambiguous : missing);
      cursor = parents[0];
    }
    return { ...conflict(unresolved), selected };
  }
  while (remaining > 0) {
    const next: Receipt[] | undefined = children.get(selected?.revision.id ?? null);
    if (!next?.length) return conflict(selected ? fork : cycle);
    if (next.length !== 1 || known.has(next[0].recordId)) return conflict(fork);
    selected = next[0];
    remaining--;
  }
  return { status: "received", selected };
}

export function rows(project: Project): Row[] {
  const byAssignment = groupBy(project.received, (r) => r.revision.assignmentId);
  const disabled = new Set(project.disabled);
  const choices = new Map(project.choices.map((c) => [c.assignmentId, c]));
  return project.packages.flatMap((manifest) =>
    manifest.tasks.map((task): Row => {
      const receipts = byAssignment.get(task.id) ?? [];
      const row = {
        manifest,
        task,
        receipts,
        reported: project.reported[task.id],
        feedbackOpenedAt: receipts.find((r) => r.feedbackOpenedAt)?.feedbackOpenedAt,
      };
      if (disabled.has(task.id))
        return { ...row, status: "disabled", reason: "分配已停用 / Disabled assignment" };
      if (!receipts.length) {
        return {
          ...row,
          status: Object.hasOwn(project.reported, task.id) ? "reported" : "pending",
        };
      }
      return { ...row, ...selection(receipts, choices.get(task.id)) };
    }),
  );
}

// Compare the chosen sides within one person's package, never across participants
// sharing a space group. On restore, group once rather than scanning per package.
export function checkSelectedRooms(list: Row[], packageId?: string) {
  const rooms = list.filter(
    ({ task, manifest }) =>
      task.space?.kind === "doorway" && (!packageId || manifest.packageId === packageId),
  );
  for (const [manifest, pair] of groupBy(rooms, (r) => r.manifest)) {
    checkRooms(manifest, (id) => pair.find((r) => r.task.id === id)?.selected?.revision);
  }
}

export function resolve(
  project: Project,
  assignmentId: string,
  recordId: string,
  reason: string,
): Project {
  if (typeof reason !== "string" || !reason.trim()) {
    throw new Error("请说明选用理由 / Explain the choice");
  }
  const list = rows(project);
  const row = list.find((r) => r.task.id === assignmentId);
  if (!row || row.status === "disabled" || !row.receipts.some((r) => r.recordId === recordId)) {
    throw new Error("请选取本分配中的有效答卷 / Choose an active record from this assignment");
  }
  const choice = {
    assignmentId,
    recordId,
    reason: reason.trim(),
    at: new Date().toISOString(),
    knownRecordIds: row.receipts.map((r) => r.recordId),
  };
  const resolution = selection(row.receipts, choice);
  if (!resolution.selected) throw new Error(resolution.reason);
  row.selected = resolution.selected;
  checkSelectedRooms(list, row.manifest.packageId);
  return { ...project, choices: [...project.choices, choice] };
}
