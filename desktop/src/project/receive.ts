import type { ImportReport, Receipt, ResponseItem, Result, Row } from "../contracts.ts";
import { uniqueTip } from "../revisions.ts";
import type { Project } from "./model.ts";
import { checkSelectedRooms, reportTarget, rows } from "./rows.ts";

// Compare validated JSON values rather than serialized bytes: object key order is not identity.
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const fields = Object.keys(a);
  return (
    fields.length === Object.keys(b).length &&
    fields.every((key) => Object.hasOwn(b, key) && same(Reflect.get(a, key), Reflect.get(b, key)))
  );
}

// A delayed file may close a cycle or reveal a foreign parent that was not present
// when validating that file alone. Do not guess a parent for a same-ID collision.
export function checkLinks(
  receipts: Receipt[],
  versions = Map.groupBy(receipts, (r) => r.revision.id),
) {
  for (const group of versions.values()) {
    if (group.some((r) => r.revision.assignmentId !== group[0].revision.assignmentId)) {
      throw new Error("不同分配不能共用版本标识 / Revision ID reused across assignments");
    }
  }
  const done = new Set<string>();
  for (const record of receipts) {
    const seen = new Set<string>();
    let cursor: Receipt | undefined = record;
    while (cursor && cursor.revision.parentId !== null && !done.has(cursor.recordId)) {
      if (seen.has(cursor.recordId)) throw new Error("版本引用形成环 / Revision cycle");
      seen.add(cursor.recordId);
      const parents: Receipt[] | undefined = versions.get(cursor.revision.parentId);
      if (!parents) break;
      if (parents[0].revision.assignmentId !== record.revision.assignmentId) {
        throw new Error("父版本跨分配 / Parent belongs to a different assignment");
      }
      if (parents.length !== 1) break;
      cursor = parents[0];
    }
    for (const id of seen) done.add(id);
  }
}

const evidence: Record<ResponseItem["state"], number> = {
  pending: 0,
  skipped: 1,
  draft: 2,
  final: 3,
  revising: 4,
};

function unresolved(row: Row) {
  return row.status === "conflict" || row.status === "disabled";
}

export function summarizeImports(project: Project, list: ImportReport[]) {
  // A later file can supply a missing parent. Count only this batch's still-open assignments.
  const ids = new Set(list.flatMap((r) => r.conflictIds));
  return {
    added: list.reduce((sum, r) => sum + r.added, 0),
    duplicates: list.reduce((sum, r) => sum + r.duplicates, 0),
    conflicts:
      ids.size && rows(project).filter((row) => ids.has(row.task.id) && unresolved(row)).length,
  };
}

/** The caller has validated the input against its exact issued manifest. */
export function receive(project: Project, result: Result) {
  const reported = { ...project.reported };
  const versions = Map.groupBy(project.received, (r) => r.revision.id);
  const opened = new Map<string, string>();
  const incoming: Receipt[] = [];
  const touched = new Map<string, ResponseItem>();
  const receivedAt = new Date().toISOString();
  let duplicates = 0;
  for (const item of result.items) {
    touched.set(item.assignmentId, item);
    for (const revision of item.revisions) {
      const existing = versions.get(revision.id) ?? [];
      const duplicate = existing.find((r) => same(r.revision, revision));
      if (duplicate) {
        if (!duplicate.feedbackOpenedAt && item.feedbackOpenedAt) {
          opened.set(duplicate.recordId, item.feedbackOpenedAt);
        }
        duplicates++;
        continue;
      }
      const record = {
        recordId: crypto.randomUUID(),
        receivedAt,
        revision,
        consent: result.consent,
        ...(item.feedbackOpenedAt ? { feedbackOpenedAt: item.feedbackOpenedAt } : {}),
      };
      incoming.push(record);
      existing.push(record);
      versions.set(revision.id, existing);
    }
  }
  const known = project.received.map((r) =>
    opened.has(r.recordId) ? { ...r, feedbackOpenedAt: opened.get(r.recordId) } : r,
  );
  const next = { ...project, received: [...known, ...incoming], reported };
  checkLinks(next.received, versions);
  const added = new Set(incoming.map((r) => r.recordId));
  const conflictIds: string[] = [];
  const updated = rows(next);
  checkSelectedRooms(updated, result.packageId);
  for (const row of updated) {
    const id = row.task.id;
    const item = touched.get(id);
    if (!item) continue;
    if (!item.revisions.length) {
      const previous = reported[id];
      if (!row.receipts.length && (!previous || evidence[item.state] > evidence[previous])) {
        reported[id] = item.state;
      }
      continue;
    }
    if (unresolved(row)) conflictIds.push(id);

    // A report belongs to the tip of its own chain. A delayed prefix or a
    // different branch cannot describe work on the chosen revision.
    const tip = reportTarget(next, row);
    if (!tip) {
      delete reported[id];
      continue;
    }
    if (!same(uniqueTip(item.revisions), tip.revision)) continue;
    // No trusted clock orders two reports of the same revision. Keep evidence
    // of editing that revision only until a new version supersedes it.
    if (added.has(tip.recordId) || reported[id] !== "revising") reported[id] = item.state;
  }
  return {
    project: next,
    added: incoming.length,
    duplicates,
    conflicts: conflictIds.length,
    conflictIds,
  };
}
