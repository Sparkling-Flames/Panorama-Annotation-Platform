import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOCK, FORMAT, INTERACTION, RELEASE } from "../contracts.ts";
import type { Draft, Job, Manifest, Result, Revision, Work } from "../contracts.ts";
import { ENGINE_VERSION, fit, updateBaselines } from "../geometry/index.ts";
import { accept, commit, recordPreview, redo, undo } from "../core/history.ts";
import { reposition } from "../editor/editing.ts";
import type { Drawing, Ring } from "../model.ts";
import {
  validateManifest,
  validateResult,
  validateWork,
  validateDraft,
  validateRevision,
} from "./index.ts";

const at = "2026-12-12T03:00:00.000Z";
const id = "e9766ec3-f7a2-4da8-9a9d-29ed5bd45f36";
const job: Job = {
  id: "assignment-1",
  taskId: "task-1",
  purpose: "formal",
  assist: false,
  target: "厨房",
  instruction: "",
  media: {
    id,
    file: "media/" + id + ".jpg",
    mime: "image/jpeg",
    width: 1024,
    height: 512,
    bytes: 34567,
  },
};
const other: Job = { ...job, id: "assignment-2", taskId: "task-2", assist: true };
const manifest: Manifest = {
  projectId: "project",
  batchId: "batch",
  packageId: "package",
  participantId: "标注者-7",
  format: "panotask",
  version: FORMAT,
  requires: ["single-room", "manhattan"],
  tasks: [job, other],
  notice: { version: "v1", text: "用途和交回方式" },
};
const ring: Ring = {
  id: "room",
  closed: true,
  pairs: [0.123, 0.381, 0.623, 0.87].map((u, i) => ({
    id: "p" + i,
    top: { id: "t" + i, u, v: 0.26, original: { u, v: 0.26 }, source: "click" },
    bottom: {
      id: "b" + i,
      u: u + 0.002,
      v: 0.76,
      original: { u: u + 0.002, v: 0.76 },
      source: "click",
    },
  })),
};
const effort = {
  rule: CLOCK,
  sessions: [{ activeMs: 248.1, interrupted: true, anomaly: false }],
} as const;
const answer: Revision = {
  id: "rev-1",
  assignmentId: job.id,
  parentId: null,
  createdAt: at,
  program: RELEASE,
  interaction: INTERACTION,
  ring,
  previews: [],
  effort: { ...effort, sessions: [...effort.sessions] },
  actual: "specified",
  outcome: "complete",
  note: "",
};
const draft: Draft = {
  id: "draft-2",
  parentId: null,
  drawing: { ring, sequence: 4, past: [], future: [], previews: [] },
  actual: "unclear",
  outcome: "partial",
  note: "",
  effort: { rule: CLOCK, sessions: [] },
};
const consent = { version: "v1", at };
const work: Work = {
  manifest,
  consent,
  selected: other.id,
  items: {
    [job.id]: { revisions: [answer], draft: null, skipped: false },
    [other.id]: { revisions: [], draft, skipped: false },
  },
};
const result: Result = {
  format: "panoresult",
  version: FORMAT,
  projectId: manifest.projectId,
  batchId: manifest.batchId,
  packageId: manifest.packageId,
  participantId: manifest.participantId,
  exportedAt: at,
  consent,
  items: [
    { assignmentId: job.id, taskId: job.taskId, assetId: id, state: "final", revisions: [answer] },
    { assignmentId: other.id, taskId: other.taskId, assetId: id, state: "draft", revisions: [] },
  ],
};

const invalid = (callback: () => unknown) =>
  assert.throws(callback, /[\u4e00-\u9fff].*\/.*[A-Za-z]/);

test("EX3–4: manifests whitelist personal content, declare required capabilities and fix image metadata", () => {
  assert.deepEqual(validateManifest(manifest), manifest);
  for (const bad of [
    null,
    {},
    { ...manifest, version: 2 },
    { ...manifest, format: "panoresult" },
    { ...manifest, requires: ["single-room"] },
    { ...manifest, requires: [...manifest.requires, "multi-room"] },
    { ...manifest, requires: [...manifest.requires, "manhattan"] },
    { ...manifest, participants: ["another"] },
    { ...manifest, packageId: "../existing" },
    { ...manifest, participantId: " " },
    { ...manifest, participantId: "a".repeat(65) },
    { ...manifest, tasks: [] },
    { ...manifest, tasks: [job, job] },
    { ...manifest, tasks: [job, { ...other, taskId: job.taskId }] },
    { ...manifest, tasks: [job, { ...other, id: job.id }] },
    { ...manifest, tasks: [job, { ...other, media: { ...other.media, bytes: 200 } }] },
    { ...manifest, tasks: [job, { ...other, media: { ...other.media, file: "../other.jpg" } }] },
    { ...manifest, tasks: [job, { ...other, media: { ...other.media, width: 512 } }] },
    { ...manifest, tasks: [job, { ...other, reference: ring }] },
  ])
    invalid(() => validateManifest(bad));
});

test("WR2–3/ED2: partial known geometry round trips without invented closure; unknown fields and invalid coordinates fail", () => {
  const incomplete: Revision = {
    ...answer,
    outcome: "partial",
    ring: { ...ring, closed: false },
    note: "遮挡",
  };
  assert.deepEqual(validateRevision(incomplete, job), incomplete);
  invalid(() => validateRevision({ ...incomplete, note: "   " }, job));
  invalid(() => validateRevision({ ...incomplete, outcome: "complete" }, job));
  invalid(() => validateRevision({ ...answer, actual: "unclear" }, job));
  invalid(() =>
    validateRevision(
      { ...answer, effort: { ...effort, sessions: [{ ...effort.sessions[0], activeMs: -1 }] } },
      job,
    ),
  );
  invalid(() => validateRevision({ ...answer, createdAt: "unknown" }, job));
  invalid(() => validateRevision({ ...answer, ring: { ...ring, order: ["p0"] } }, job));
  const overlap = structuredClone(answer);
  overlap.ring.pairs[1].bottom.id = overlap.ring.pairs[0].top.id;
  invalid(() => validateRevision(overlap, job));
  for (const u of [NaN, Infinity, 1, -0.0001]) {
    const clone = structuredClone(incomplete);
    clone.ring.pairs[2].top.original.u = u;
    invalid(() => validateRevision(clone, job));
  }
  const hidden = structuredClone(incomplete);
  hidden.ring.pairs[0].bottom.source = "assist";
  invalid(() => validateRevision(hidden, job));
});

test("ED2 WR4: click coordinates must agree with their origin, while a manual edit keeps both", () => {
  const changed = structuredClone(result);
  const first = changed.items[0].revisions[0];
  first.ring.pairs[0].top.original.u = 0.95;
  invalid(() => validateResult(changed, manifest));
  first.ring = reposition(structuredClone(ring), "p0", "top", { u: 0.125, v: 0.24 });
  const top = validateResult(changed, manifest).items[0].revisions[0].ring.pairs[0].top;
  assert.equal(top.source, "manual");
  assert.deepEqual(top.original, { u: 0.123, v: 0.26 });
  assert.deepEqual([top.u, top.v], [0.125, 0.24]);
  first.ring.pairs[0].bottom.original.v = 0.7;
  invalid(() => validateResult(changed, manifest));
});

test("WR4: cumulative result matches every assignment; missing outside parent and fork are retained, cycles and cross-links rejected", () => {
  assert.deepEqual(validateResult(result, manifest), result);
  const set = (...revisions: Revision[]) => ({
    ...result,
    items: [{ ...result.items[0], revisions }, result.items[1]],
  });
  const later = { ...answer, id: "rev-2", parentId: answer.id };
  const branch = { ...later, id: "rev-branch" };
  validateResult(set(later), manifest);
  validateResult(set(branch, later, answer), manifest);
  invalid(() => validateResult(set(), manifest));
  invalid(() => validateResult(set(answer, answer), manifest));
  invalid(() => validateResult(set({ ...answer, parentId: answer.id }), manifest));
  invalid(() => validateResult(set({ ...answer, parentId: later.id }, later), manifest));
  const cross = set(later);
  cross.items[1] = {
    ...cross.items[1],
    state: "final",
    revisions: [{ ...answer, assignmentId: other.id }],
  };
  invalid(() => validateResult(cross, manifest));
  for (const bad of [
    { ...result, participantId: "other" },
    { ...result, consent: { ...consent, version: "obsolete" } },
    { ...result, items: result.items.slice(0, 1) },
    { ...result, items: [...result.items, result.items[1]] },
    { ...result, items: [result.items[0], { ...result.items[1], state: "final" }] },
    { ...result, items: [{ ...result.items[0], taskId: other.taskId }, result.items[1]] },
    { ...result, items: [{ ...result.items[0], draft }, result.items[1]] },
    { ...result, items: [{ ...result.items[0], feedbackOpenedAt: at }, result.items[1]] },
  ])
    invalid(() => validateResult(bad, manifest));
});

test("WR1: recovery validates consent, selected assignment, every draft and exact local revision ancestry", () => {
  assert.deepEqual(validateWork(work), work);
  invalid(() => validateWork({ ...work, selected: "other" }));
  invalid(() => validateWork({ ...work, consent: null }));
  invalid(() => validateWork({ ...work, items: { ...work.items, extra: work.items[other.id] } }));
  invalid(() => validateWork({ ...work, items: { [job.id]: work.items[job.id] } }));
  const wrong = structuredClone(work);
  wrong.items[other.id].draft!.parentId = answer.id;
  invalid(() => validateWork(wrong));
  const orphan = structuredClone(work);
  orphan.items[job.id].revisions[0].parentId = "missing";
  invalid(() => validateWork(orphan));
  const before = structuredClone(work);
  before.items[other.id].draft = null;
  before.items[job.id].revisions = [];
  before.consent = null;
  validateWork(before);
});

test("WR1: after consent the selected assignment must open as a draft or a finalized version", () => {
  const empty = structuredClone(work);
  empty.items[other.id].draft = null;
  invalid(() => validateWork(empty));
  // An unopened task may remain empty while a finalized task is selected.
  empty.selected = job.id;
  validateWork(empty);
});

function shown(): Drawing {
  const fitResult = fit(ring);
  assert.ok(fitResult.ok);
  return recordPreview(draft.drawing, {}, fitResult, ENGINE_VERSION, true);
}

test("MA1/4: a live preview may be resumed only with the same draft. Finals must preserve decisions and pair identities", () => {
  const first = shown();
  validateDraft({ ...draft, drawing: first }, other);
  invalid(() => validateDraft({ ...draft, drawing: first }, job));
  invalid(() => validateDraft({ ...draft, drawing: { ...first, sequence: 5 } }, other));
  invalid(() =>
    validateRevision({ ...answer, assignmentId: other.id, previews: first.previews }, other),
  );
  const applied = accept(first, first.previews[0].id, true);
  const restored = undo(applied);
  validateDraft({ ...draft, drawing: restored }, other);
  const final = { ...answer, assignmentId: other.id, previews: restored.previews };
  validateRevision(final, other);
  invalid(() => validateRevision({ ...final, assignmentId: job.id }, job));
  const wrong = structuredClone(restored);
  wrong.future[0].assistId = "missing";
  invalid(() => validateDraft({ ...draft, drawing: wrong }, other));
  for (const preview of [
    { ...restored.previews[0], options: { axis: "missing" } },
    { ...restored.previews[0], angle: restored.previews[0].angle + Math.PI / 4 },
    { ...restored.previews[0], actions: ["shown", "dismissed", "accepted"] },
    { ...restored.previews[0], actions: ["shown", "accepted", "redone"] },
    { ...restored.previews[0], output: { ...ring, pairs: [...ring.pairs].reverse() } },
  ])
    invalid(() => validateRevision({ ...final, previews: [preview] }, other));
});

test("WR1/MA4: a restored assist must match both sides of its undo step", () => {
  const preview = shown();
  const applied = accept(preview, preview.previews[0].id, true);
  const check = (drawing: Drawing) => validateDraft({ ...draft, drawing }, other);
  check(redo(undo(applied)));
  const unlinked = structuredClone(applied);
  delete unlinked.past.at(-1)!.assistId;
  invalid(() => check(unlinked));
  // Serialized snapshots do not share objects with the recorded preview.
  const damaged: Drawing = JSON.parse(JSON.stringify(applied));
  damaged.ring.pairs.pop();
  invalid(() => check(damaged));
  const stale = undo(applied);
  stale.previews[0].actions.pop();
  invalid(() => check(stale));
  const shortened = structuredClone(applied);
  shortened.previews[0].output.pairs[0].baseline = 1e-9;
  invalid(() => check(shortened));
});

test("WR5: feedback belongs to a new assignment with an explicit source record and revision", () => {
  const retry: Job = {
    ...job,
    id: "retry",
    source: {
      revisionId: answer.id,
      assignmentId: job.id,
      recordId: "r-1",
      ring,
      feedback: "请核对右侧墙角",
    },
  };
  const m = { ...manifest, tasks: [retry], requires: ["single-room", "feedback"] };
  validateManifest(m);
  invalid(() => validateManifest({ ...m, tasks: [{ ...retry, id: job.id }] }));
  const revision = {
    ...answer,
    id: "retry-1",
    sourceRevisionId: answer.id,
    assignmentId: retry.id,
  };
  validateRevision(revision, retry);
  invalid(() => validateRevision({ ...revision, sourceRevisionId: "other" }, retry));
  invalid(() => validateRevision({ ...revision, parentId: answer.id }, retry));
});

test("MA1/4: only a recorded adoption may introduce assisted points in a first independent response", () => {
  const first = shown();
  const adopted = accept(first, first.previews[0].id, true);
  const final = {
    ...answer,
    assignmentId: other.id,
    previews: adopted.previews,
    ring: adopted.ring,
  };
  validateRevision(final, other);
  invalid(() => validateRevision({ ...final, previews: [] }, other));
  invalid(() =>
    validateDraft({ ...draft, drawing: { ...adopted, previews: [], past: [] } }, other),
  );
  const revision = { ...final, id: "next", parentId: answer.id, previews: [] };
  validateRevision(revision, other);
  const unaccepted = structuredClone(final);
  unaccepted.previews[0].actions = ["shown", "dismissed"];
  invalid(() => validateRevision(unaccepted, other));
});

test("MA2: altered preview options cannot authorize movement outside the selected walls", () => {
  const first = shown();
  first.previews[0].options = { edges: ["p0"] };
  invalid(() => validateDraft({ ...draft, drawing: first }, other));
});

test("EX3: participant identifiers use the same restrictions when issuing and receiving", () => {
  invalid(() => validateManifest({ ...manifest, participantId: "bad\u007fcode" }));
});

test("MA4: adopting, manually modifying one endpoint and refitting keep the prior evidence valid", () => {
  const first = shown();
  const adopted = accept(first, first.previews[0].id, true);
  const old = adopted.ring.pairs[0].top;
  const adjusted = reposition(adopted.ring, "p0", "top", { u: old.u + 0.001, v: old.v - 0.001 });
  const manual = commit(adopted, updateBaselines(adopted.ring, adjusted));
  const result = fit(manual.ring);
  assert.ok(result.ok);
  const next = recordPreview(manual, {}, result, ENGINE_VERSION, true);
  const second = accept(next, next.previews[1].id, true);
  const reverted = undo(second);
  for (const drawing of [manual, next, second, reverted, redo(reverted)]) {
    validateDraft(JSON.parse(JSON.stringify({ ...draft, drawing })), other);
  }
  validateRevision(
    { ...answer, assignmentId: other.id, ring: reverted.ring, previews: reverted.previews },
    other,
  );
});
