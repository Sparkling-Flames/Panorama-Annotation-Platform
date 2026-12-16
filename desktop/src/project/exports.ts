import { FORMAT, RELEASE } from "../contracts.ts";
import type { Receipt, Row } from "../contracts.ts";
import type { Project } from "./model.ts";
import { rows } from "./rows.ts";
import { pendingReviews } from "./targets.ts";
import { methodOf, previewUsage } from "./method.ts";

function version(receipt: Receipt) {
  const { previews, ring, effort } = receipt.revision;
  const active = previews.filter((p) => ["accepted", "redone"].includes(p.actions.at(-1)!));
  return {
    ...receipt,
    assistance: {
      ...previewUsage(previews),
      undone: previews.some((p) => p.actions.includes("undone")),
      activePreviewIds: active.map((p) => p.id),
      retainedEndpointIds: ring.pairs
        .flatMap((pair) => [pair.top, pair.bottom])
        .filter((p) => p.source === "assist")
        .map((p) => p.id),
    },
    timing: {
      observedMs: effort.sessions.length
        ? effort.sessions.reduce((sum, s) => sum + s.activeMs, 0)
        : null,
      interrupted: effort.sessions.some((s) => s.interrupted),
      anomaly: effort.sessions.some((s) => s.anomaly),
    },
  };
}

function batchRows(all: Row[], batchId?: string) {
  if (batchId === undefined) return all;
  const batch = all.filter((r) => r.manifest.batchId === batchId);
  if (!batch.length) throw new Error("未找到所选批次 / Unknown batch");
  return batch;
}

/** One assignment per row. An explicit record ID distinguishes same-version collisions. */
export function exportData(project: Project, batchId?: string) {
  const choices = Map.groupBy(project.choices, (c) => c.assignmentId);
  const selected = batchRows(rows(project), batchId);
  return {
    format: "panorama-individual-responses",
    version: FORMAT,
    program: RELEASE,
    projectId: project.id,
    assignments: selected.map(({ manifest, task, receipts, status, selected, reason }) => ({
      batchId: manifest.batchId,
      packageId: manifest.packageId,
      participantId: manifest.participantId,
      noticeVersion: manifest.notice.version,
      annotationMethod: methodOf({ manifest, task, receipts }),
      task,
      status,
      reason,
      reported: project.reported[task.id],
      selectedRecordId: selected?.recordId ?? null,
      choices: choices.get(task.id) ?? [],
      versions: receipts.map(version),
    })),
  };
}

function cell(value: string | number) {
  const text = String(value);
  // A code supplied by another person must not become a formula when opened in Excel.
  const safe = /^\s*[=+@-]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function progressCSV(project: Project, batchId?: string): string {
  const header = [
    "batch_id",
    "package_id",
    "participant_id",
    "asset_id",
    "task_id",
    "assignment_id",
    "purpose",
    "condition",
    "kind",
    "status",
    "reported",
    "versions",
    "selected_record_id",
    "outcome",
    "actual",
    "feedback_opened",
    "reason",
    "space_mode",
    "space_group",
    "space_key",
    "space_label",
    "closure_evidence",
    "closure_from",
    "closure_to",
    "actual_space_key",
    "special_report",
    "oos_reason",
    "pending_record_id",
    "needs_review",
  ];
  const all = rows(project);
  const selectedRows = batchRows(all, batchId);
  const pending = pendingReviews(all, project.reviews);
  const records = selectedRows.map(({ manifest, task, receipts, selected, status, reason }) => [
    manifest.batchId,
    manifest.packageId,
    manifest.participantId,
    task.media.id,
    task.taskId,
    task.id,
    task.purpose,
    methodOf({ manifest, task, receipts }),
    task.source ? "feedback" : "initial",
    status,
    project.reported[task.id] ?? "",
    receipts.length,
    selected?.recordId ?? "",
    selected?.revision.outcome ?? "",
    selected?.revision.actual ?? "",
    receipts.some((r) => r.feedbackOpenedAt) ? "reported" : "",
    reason ?? "",
    task.space?.kind ?? "single",
    task.space?.groupId ?? "",
    task.space?.key ?? "",
    task.space?.label ?? "",
    selected?.revision.ring.closure?.evidence ?? "",
    selected?.revision.ring.closure?.from ?? "",
    selected?.revision.ring.closure?.to ?? "",
    selected?.revision.actualSpaceKey ?? "",
    selected?.revision.report?.kind ?? "",
    selected?.revision.report?.kind === "oos" ? selected.revision.report.reason : "",
    pending.get(task.id) ?? "",
    pending.has(task.id) ? "yes" : "no",
  ]);
  return (
    "\ufeff" + [header, ...records].map((line) => line.map(cell).join(",")).join("\r\n") + "\r\n"
  );
}
