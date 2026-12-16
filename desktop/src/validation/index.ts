import { CLOCK, FORMAT, INTERACTION, OOS_REASONS } from "../contracts.ts";
import type { Consent, Draft, Job, Manifest, Result, Revision, Work } from "../contracts.ts";
import { sameSpace } from "../spaces.ts";
import { uniqueTip } from "../revisions.ts";
import { checkPeerAxes, checkRooms, checkSpace } from "./spaces.ts";
import { checkDrawing, checkOrigins, checkPreviews, checkRing } from "./drawing.ts";
import { check, id, incompatible, shape, text, timestamp } from "./fields.ts";
import { responseContext, validateManifest } from "./manifest.ts";

export { validateManifest };

function submission(data: Draft | Revision, job: Job, group: Job[]) {
  check(id(data.id), "id");
  check(
    data.parentId === null ||
      (id(data.parentId) && data.parentId !== data.id && data.parentId !== job.source?.revisionId),
    "parentId",
    "父版本引用无效 / Invalid parent revision",
  );
  check(["specified", "other", "unclear", "unsuitable"].includes(data.actual), "actual");
  if (data.actual === "other") {
    const space = job.space;
    check(
      space &&
        !job.source &&
        data.actualSpaceKey !== space.key &&
        group.some(
          (j) =>
            !j.source &&
            j.media.id === job.media.id &&
            j.space?.groupId === space.groupId &&
            j.space.key === data.actualSpaceKey,
        ),
      "actualSpaceKey",
      "请指定同组的另一个空间 / Select a different space in this group",
    );
  } else check(data.actualSpaceKey === undefined, "actualSpaceKey");
  if (job.space?.kind === "doorway")
    check(
      data.outcome === "complete",
      "outcome",
      "门洞每侧必须完整闭合后再定稿 / Each room needs a closed outline",
    );
  else check(["complete", "partial", "unable"].includes(data.outcome), "outcome");
  check(typeof data.note === "string", "note");
  const { effort } = data;
  shape(effort, "rule sessions", "effort");
  check(effort.rule === CLOCK, "effort.rule", incompatible);
  check(Array.isArray(effort.sessions), "effort.sessions");
  for (const session of effort.sessions) {
    shape(session, "activeMs anomaly interrupted", "effort.session");
    check(Number.isFinite(session.activeMs) && session.activeMs >= 0, "effort.activeMs");
    check(
      typeof session.interrupted === "boolean" && typeof session.anomaly === "boolean",
      "effort.session",
    );
  }
}

export function validateDraft(value: unknown, job: Job, group: Job[] = []): Draft {
  const d = shape<Draft>(
    value,
    "id parentId drawing effort actual actualSpaceKey outcome note",
    "draft",
  );
  submission(d, job, group);
  checkDrawing(d.drawing, job.assist, job.space, job.level);
  check(
    d.drawing.depthViewed === undefined || (d.drawing.depthViewed === true && job.depth),
    "draft.depthViewed",
  );
  if (!job.source && !d.parentId) checkOrigins(d.drawing.ring, d.drawing.previews);
  return d;
}

export function validateRevision(value: unknown, job: Job, group: Job[] = []): Revision {
  const rev = shape<Revision>(
    value,
    "id assignmentId parentId sourceRevisionId createdAt program interaction ring previews blockedFits depthViewed effort actual actualSpaceKey outcome note report",
    "revision",
  );
  submission(rev, job, group);
  check(rev.assignmentId === job.id, "revision.assignmentId");
  check(
    rev.sourceRevisionId === job.source?.revisionId && rev.id !== rev.sourceRevisionId,
    "revision.sourceRevisionId",
  );
  check(timestamp(rev.createdAt) && text(rev.program), "revision.createdAt");
  check(rev.interaction === INTERACTION, "revision.interaction", incompatible);
  if (rev.report !== undefined) {
    const report = rev.report;
    shape(report, "kind reason", "report");
    check(!job.space && rev.outcome === "unable", "report");
    if (report.kind === "oos") {
      check(rev.actual === "unsuitable" && OOS_REASONS.includes(report.reason), "report.reason");
      if (report.reason === "other") check(text(rev.note), "note");
    } else {
      check(
        report.kind === "doorway" && rev.actual === "unclear" && !("reason" in report),
        "report",
      );
    }
  } else if (rev.outcome !== "complete" || rev.actual !== "specified")
    check(text(rev.note), "note", "请填写原因 / A reason is required");
  checkRing(rev.ring, job.assist, rev.outcome === "complete", "revision.ring", job.space);
  checkPreviews(rev, job.assist, "revision", undefined, job.space, job.level);
  check(
    rev.depthViewed === undefined || (rev.depthViewed === true && job.depth),
    "revision.depthViewed",
  );
  if (!job.source && !rev.parentId) checkOrigins(rev.ring, rev.previews);
  return rev;
}

function consent(c: Consent, m: Manifest) {
  shape(c, "version at", "consent");
  check(
    c.version === m.notice.version && timestamp(c.at),
    "consent",
    "告知确认记录不匹配 / Notice acknowledgement does not match",
  );
}

function feedback(job: Job, at?: string) {
  if (at !== undefined) check(job.source && timestamp(at), "feedbackOpenedAt");
}

// A result may arrive out of order. Dangling parents are resolved by the project
// when the other file arrives. Known cross-assignment links and cycles are invalid.
function ancestry(revisions: Map<string, Revision>) {
  const done = new Set<string>();
  for (const start of revisions.values()) {
    const visiting = new Set<string>();
    let current: Revision | undefined = start;
    while (current) {
      check(
        current.assignmentId === start.assignmentId,
        "parentId",
        "父版本跨分配 / Parent belongs to a different assignment",
      );
      if (done.has(current.id)) break;
      check(!visiting.has(current.id), "parentId", "版本引用形成环 / Revision cycle");
      visiting.add(current.id);
      current = current.parentId === null ? undefined : revisions.get(current.parentId);
    }
    for (const revisionId of visiting) done.add(revisionId);
  }
}

export function validateResult(value: unknown, manifest: Manifest): Result {
  const r = shape<Result>(
    value,
    "format version projectId batchId packageId participantId exportedAt consent items",
    "result",
  );
  check(r.format === "panoresult" && r.version === FORMAT, "result.version", incompatible);
  for (const field of ["projectId", "batchId", "packageId", "participantId"] as const) {
    check(
      r[field] === manifest[field],
      field,
      "与原发放清单不符 / Does not match the issued package",
    );
  }
  check(timestamp(r.exportedAt), "exportedAt");
  consent(r.consent, manifest);
  const expected = new Map(manifest.tasks.map((j) => [j.id, j]));
  const all = new Map<string, Revision>();
  check(Array.isArray(r.items) && r.items.length === expected.size, "items");
  for (const [i, item] of r.items.entries()) {
    const path = "items[" + i + "]";
    shape(
      item,
      "assignmentId taskId assetId space policy source feedbackOpenedAt state revisions",
      path,
    );
    if (item.space !== undefined) checkSpace(item.space, path + ".space");
    const j = expected.get(item.assignmentId);
    check(
      j &&
        item.taskId === j.taskId &&
        item.assetId === j.media.id &&
        sameSpace(j.space, item.space),
      path,
      "分配或素材不匹配 / Assignment or asset mismatch",
    );
    expected.delete(item.assignmentId);
    const context = responseContext(j, manifest);
    for (const key of ["policy", "source"] as const) {
      const original = context[key],
        field = path + "." + key;
      if (!original) {
        check(item[key] === undefined, field);
        continue;
      }
      const returned = shape<Record<string, unknown>>(
        item[key],
        Object.keys(original).join(" "),
        field,
      );
      check(
        Object.entries(original).every(([k, v]) => returned[k] === v),
        field,
        "作答条件或返工来源与发放清单不符 / Policy or feedback source differs from the issued task",
      );
    }
    feedback(j, item.feedbackOpenedAt);
    check(Array.isArray(item.revisions), path + ".revisions");
    const states = item.revisions.length ? ["final", "revising"] : ["pending", "draft", "skipped"];
    check(states.includes(item.state), path + ".state");
    for (const revision of item.revisions) {
      const v = validateRevision(revision, j, manifest.tasks);
      check(!all.has(v.id), path + ".revisions", "答卷版本重复 / Duplicate revision ID");
      all.set(v.id, v);
    }
  }
  check(all.size, "items", "没有已定稿的答卷 / No finalized responses");
  ancestry(all);
  if (manifest.tasks[0].space?.kind === "doorway") {
    const revisions = (id: string) => r.items.find((item) => item.assignmentId === id)!.revisions;
    checkRooms(manifest, (id) => uniqueTip(revisions(id)), revisions);
  }
  return r;
}

export function validateWork(value: unknown): Work {
  const w = shape<Work>(value, "manifest consent selected items", "work");
  const m = validateManifest(w.manifest);
  if (w.consent !== null) consent(w.consent, m);
  check(
    m.tasks.some((j) => j.id === w.selected),
    "selected",
  );
  const keys = m.tasks.map((j) => j.id);
  shape(w.items, keys.join(" "), "items");
  const ids = new Set<string>();
  for (const j of m.tasks) {
    const item = w.items[j.id],
      path = "items." + j.id;
    shape(item, "revisions draft skipped feedbackOpenedAt", path);
    check(typeof item.skipped === "boolean" && Array.isArray(item.revisions), path);
    feedback(j, item.feedbackOpenedAt);
    if (w.consent === null)
      check(
        !item.skipped && !item.revisions.length && !item.draft && !item.feedbackOpenedAt,
        "consent",
      );
    else if (w.selected === j.id)
      check(
        item.draft || item.revisions.length,
        path,
        "当前任务缺少草稿或定稿 / Selected task has no draft or finalized version",
      );
    let parent: string | null = null;
    for (const rev of item.revisions) {
      validateRevision(rev, j, m.tasks);
      check(
        !ids.has(rev.id) && rev.parentId === parent,
        path + ".revisions",
        "本地修订链不完整 / Broken local revision history",
      );
      ids.add(rev.id);
      parent = rev.id;
    }
    if (item.draft !== null) {
      const d = validateDraft(item.draft, j, m.tasks);
      check(d.parentId === parent && !ids.has(d.id), path + ".draft");
      ids.add(d.id);
    }
  }
  const revisions = (id: string) => w.items[id].revisions;
  if (m.tasks[0].space?.kind === "doorway")
    for (const job of m.tasks) {
      const { draft } = w.items[job.id];
      if (draft) checkPeerAxes(m, job, draft.drawing.previews, revisions);
    }
  checkRooms(m, (id) => revisions(id).at(-1), revisions);
  return w;
}
