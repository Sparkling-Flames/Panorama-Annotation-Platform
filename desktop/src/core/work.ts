import { CLOCK, FORMAT, INTERACTION, RELEASE } from "../contracts.ts";
import type {
  Draft,
  Job,
  Manifest,
  ResponseItem,
  Result,
  Revision,
  ReportInput,
  Work,
  WorkItem,
} from "../contracts.ts";
import { validateDraft, validateResult, validateRevision } from "../validation/index.ts";
import { responseContext } from "../validation/manifest.ts";
import { checkPeerAxes, checkRooms } from "../validation/spaces.ts";
import { discard, pending } from "./history.ts";

const now = () => new Date().toISOString();

function initial(job: Job, previous?: Revision): Draft {
  return {
    id: crypto.randomUUID(),
    parentId: previous?.id ?? null,
    actual: previous?.report ? "specified" : previous?.actual ?? "specified",
    ...(previous?.actual === "other" ? { actualSpaceKey: previous.actualSpaceKey } : {}),
    outcome: previous?.report ? "complete" : previous?.outcome ?? "complete",
    note: previous?.report ? "" : previous?.note ?? "",
    drawing: {
      ring: previous?.ring ??
        job.source?.ring ?? { id: crypto.randomUUID(), closed: false, pairs: [] },
      past: [],
      future: [],
      previews: [],
      ...(job.assist ? { blockedFits: 0 } : {}),
      sequence: 0,
    },
    effort: { rule: CLOCK, sessions: [] },
  };
}

export function createWork(manifest: Manifest): Work {
  return {
    manifest,
    consent: null,
    selected: manifest.tasks[0].id,
    items: Object.fromEntries(
      manifest.tasks.map((j) => [j.id, { draft: null, revisions: [], skipped: false }]),
    ),
  };
}
export const current = (work: Work) => work.items[work.selected];
function getJob(work: Work, id = work.selected) {
  if (!work.consent) throw Error("请先确认任务告知 / Confirm the notice first");
  const job = work.manifest.tasks.find((j) => j.id === id);
  if (!job) throw Error("没有这项分配 / Unknown assignment");
  return job;
}
function replace(work: Work, update: Partial<WorkItem>): Work {
  return { ...work, items: { ...work.items, [work.selected]: { ...current(work), ...update } } };
}
export function consent(work: Work): Work {
  if (work.consent) return work;
  return select(
    { ...work, consent: { version: work.manifest.notice.version, at: now() } },
    work.selected,
  );
}

function retire(w: Work, action: "invalidated" | "interrupted" = "invalidated") {
  const d = current(w).draft;
  if (!d) return w;
  const drawing = discard(d.drawing, action);
  return drawing === d.drawing ? w : replace(w, { draft: { ...d, drawing } });
}
export const reopen = (w: Work) => retire(w, "interrupted");

export function select(work: Work, id: string): Work {
  const job = getJob(work, id);
  const from = retire(work);
  const item = from.items[id];
  return replace(
    { ...from, selected: id },
    {
      skipped: false,
      draft: item.draft ?? (item.revisions.length ? null : initial(job)),
      ...(job.source ? { feedbackOpenedAt: item.feedbackOpenedAt ?? now() } : {}),
    },
  );
}
export function skip(work: Work): Work {
  getJob(work);
  const tasks = work.manifest.tasks;
  const pos = tasks.findIndex((j) => j.id === work.selected);
  const next = [...tasks.slice(pos + 1), ...tasks.slice(0, pos)].find(
    (j) => !work.items[j.id].revisions.length && !work.items[j.id].skipped,
  );
  const marked = replace(retire(work), { skipped: true });
  return next ? select(marked, next.id) : marked;
}
export function revise(work: Work) {
  const job = getJob(work);
  const item = current(work);
  if (item.draft || !item.revisions.length) throw Error("没有可供修订的定稿 / No revision to edit");
  return replace(work, { draft: initial(job, item.revisions.at(-1)), skipped: false });
}
export function cancelRevision(work: Work) {
  if (!current(work).draft?.parentId) throw Error("不能丢弃初稿 / Cannot discard a first draft");
  return replace(work, { draft: null, skipped: false });
}
export function withSavedDraft(work: Work, draft: Draft): Work {
  return replace(work, { draft, skipped: false });
}
export function saveDraft(work: Work, id: string, value: unknown): Work {
  const job = getJob(work, id);
  const draft = validateDraft(value, job, work.manifest.tasks);
  checkPeerAxes(work.manifest, job, draft.drawing.previews, (id) => work.items[id].revisions);
  const stored = current(work).draft;
  if (
    id !== work.selected ||
    !stored ||
    draft.id !== stored.id ||
    draft.parentId !== stored.parentId ||
    draft.drawing.sequence < stored.drawing.sequence
  )
    throw Error("草稿已过期 / Stale edit");
  return withSavedDraft(work, draft);
}
export function finish(work: Work, special?: ReportInput) {
  const job = getJob(work);
  const item = current(special ? work : retire(work));
  const draft = item.draft;
  if (!draft) throw Error("已经定稿 / Already finalized");
  if (special && pending(draft.drawing))
    throw Error("请先处理规整建议 / Review the proposed fit first");
  // A recovery copy can be edited independently. A shared draft ID cannot identify both finals.
  const revision: Revision = {
    id: crypto.randomUUID(),
    assignmentId: job.id,
    parentId: draft.parentId,
    createdAt: now(),
    ...(job.source ? { sourceRevisionId: job.source.revisionId } : {}),
    actual: special ? (special.report.kind === "oos" ? "unsuitable" : "unclear") : draft.actual,
    ...(draft.actual === "other" ? { actualSpaceKey: draft.actualSpaceKey } : {}),
    outcome: special ? "unable" : draft.outcome,
    ...(special && { report: special.report }),
    note: (special ? special.note : draft.note).trim(),
    ring: draft.drawing.ring,
    previews: draft.drawing.previews,
    ...(draft.drawing.depthViewed ? { depthViewed: true as const } : {}),
    ...(draft.drawing.blockedFits !== undefined ? { blockedFits: draft.drawing.blockedFits } : {}),
    program: RELEASE,
    interaction: INTERACTION,
    effort: draft.effort,
  };
  validateRevision(revision, job, work.manifest.tasks);
  checkRooms(work.manifest, (id) => (id === job.id ? revision : work.items[id].revisions.at(-1)));
  return replace(work, { draft: null, skipped: false, revisions: [...item.revisions, revision] });
}
export function stateOf(item: WorkItem): ResponseItem["state"] {
  if (item.revisions.length) return item.draft ? "revising" : "final";
  return item.skipped ? "skipped" : item.draft ? "draft" : "pending";
}
// Opening a task creates an empty local draft; skipping a task keeps any work.
function reportedState(item: WorkItem): ResponseItem["state"] {
  const d = item.draft;
  if (!d || item.revisions.length) return stateOf(item);
  if (d.drawing.sequence || d.note.trim() || d.outcome !== "complete" || d.actual !== "specified")
    return "draft";
  return item.skipped ? "skipped" : "pending";
}

export function resultFor(work: Work): Result {
  const { projectId, packageId, batchId, participantId, tasks } = work.manifest;
  return validateResult(
    {
      format: "panoresult",
      version: FORMAT,
      projectId,
      packageId,
      batchId,
      participantId,
      consent: work.consent,
      exportedAt: now(),
      items: tasks.map((j) => {
        const item = work.items[j.id];
        return {
          assignmentId: j.id,
          taskId: j.taskId,
          assetId: j.media.id,
          ...responseContext(j, work.manifest),
          ...(item.feedbackOpenedAt ? { feedbackOpenedAt: item.feedbackOpenedAt } : {}),
          state: reportedState(item),
          revisions: item.revisions,
        };
      }),
    },
    work.manifest,
  );
}
