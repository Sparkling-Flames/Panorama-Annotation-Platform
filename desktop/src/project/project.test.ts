import assert from "node:assert/strict";
import test from "node:test";
import { CLOCK, INTERACTION, RELEASE } from "../contracts.ts";
import type { Asset, IssuePlan, Job, Manifest, Project, Result, Revision } from "../contracts.ts";
import type { Endpoint, Ring } from "../model.ts";
import { ENGINE_VERSION, fit } from "../geometry/index.ts";
import { validateManifest, validateResult } from "../validation/index.ts";
import { exportData, feedback, issue, progressCSV, receive, resolve, rows } from "./index.ts";

const assetA = "39eeee1c-6d9b-4a19-a348-7e3c15602e20";
const assetB = "b725618c-b1a1-4bb2-86bf-e89794e61b97";
const plan: IssuePlan = {
  allocations: [
    { participantId: "W01", assetIds: [assetA] },
    { participantId: "W02", assetIds: [assetB, assetA] },
  ],
  purpose: "formal",
  assist: true,
  target: "餐厅",
  instruction: "沿可见墙角绘制",
  notice: "独立作答，交回前可暂停。",
};

function blank(): Project {
  const image = (id: string): Asset => ({
    id,
    file: `media/${id}.jpg`,
    name: "本机文件名.jpg",
    mime: "image/jpeg",
    width: 512,
    height: 256,
    bytes: 6432,
  });
  return {
    id: "test-project",
    name: "本机项目名",
    assets: [image(assetA), image(assetB)],
    packages: [],
    received: [],
    reported: {},
    disabled: [],
    choices: [],
  };
}

function issued() {
  const p = blank();
  p.packages = issue(p, plan);
  return p;
}

const at = "2026-12-12T03:00:00.000Z";
function revision(task: Job, id: string, parentId: string | null = null): Revision {
  const points = [0.125, 0.375, 0.625, 0.875].map((u, i) => {
    const end = (v: number, kind: string): Endpoint => ({
      u,
      v,
      id: kind + i,
      original: { u, v },
      source: "click",
    });
    return { id: "corner" + i, top: end(0.25, "top"), bottom: end(0.75, "bottom") };
  });
  return {
    id,
    parentId,
    assignmentId: task.id,
    actual: "specified",
    outcome: "complete",
    note: "",
    createdAt: at,
    program: RELEASE,
    interaction: INTERACTION,
    previews: [],
    ...(task.source ? { sourceRevisionId: task.source.revisionId } : {}),
    ring: { id: "r", closed: true, pairs: points },
    effort: { rule: CLOCK, sessions: [{ activeMs: 2300, anomaly: false, interrupted: false }] },
  };
}

function result(m: Manifest, ...groups: Revision[][]): Result {
  return validateResult(
    {
      format: "panoresult",
      version: 1,
      exportedAt: at,
      projectId: m.projectId,
      batchId: m.batchId,
      participantId: m.participantId,
      packageId: m.packageId,
      consent: { version: m.notice.version, at },
      items: m.tasks.map((task, i) => ({
        assignmentId: task.id,
        taskId: task.taskId,
        assetId: task.media.id,
        state: groups[i]?.length ? "final" : "pending",
        revisions: groups[i] ?? [],
        ...(task.source ? { feedbackOpenedAt: at } : {}),
      })),
    },
    validateManifest(m),
  );
}

test("EX2–3 per-person packages share tasks, preserve order, omit internal details and do not change the project", () => {
  const p = blank();
  const packs = issue(p, {
    ...plan,
    allocations: [...plan.allocations, { participantId: "W01", assetIds: [assetA, assetA] }],
  });
  const [a, b] = packs;
  assert.equal(packs.length, 2);
  assert.equal(p.packages.length, 0);
  assert.equal(a.batchId, b.batchId);
  assert.notEqual(a.packageId, b.packageId);
  assert.equal(a.tasks.length, 1);
  assert.deepEqual(
    b.tasks.map((t) => t.media.id),
    [assetB, assetA],
  );
  assert.equal(a.tasks[0].taskId, b.tasks[1].taskId);
  assert.notEqual(a.tasks[0].id, b.tasks[1].id);
  assert.deepEqual(a.requires, ["single-room", "manhattan"]);
  assert.doesNotMatch(JSON.stringify(a), /本机|W02/);
  assert.deepEqual(a.notice, b.notice);

  p.packages = packs;
  const [other] = issue(p, {
    ...plan,
    allocations: [{ participantId: "W03", assetIds: [assetA] }],
  });
  assert.equal(other.tasks[0].taskId, a.tasks[0].taskId);
  assert.equal(other.notice.version, a.notice.version);
  assert.notEqual(other.batchId, a.batchId);
  const [manual] = issue(p, { ...plan, assist: false, notice: "新版告知" });
  assert.notEqual(manual.tasks[0].taskId, a.tasks[0].taskId);
  assert.deepEqual(manual.requires, ["single-room"]);
  assert.notEqual(manual.notice.version, a.notice.version);
  assert.throws(() => issue(p, plan), /重发|resend/i);
});

test("EX2 refuses an unusable plan before any package is added", () => {
  const p = blank();
  for (const partial of [
    { allocations: [] },
    { allocations: [{ participantId: "", assetIds: [assetA] }] },
    { allocations: [{ participantId: "A/B", assetIds: [assetA] }] },
    { allocations: [{ participantId: "W01", assetIds: ["missing"] }] },
    { notice: "  " },
    { target: " " },
  ])
    assert.throws(() => issue(p, { ...plan, ...partial }));
  assert.deepEqual(p, blank());
});

test("WR3, EX5 cumulative receipts are idempotent and an older summary cannot undo receipt", () => {
  const p = issued();
  const m = p.packages[1];
  const [a, b] = m.tasks;
  const head = revision(a, "v1"),
    child = revision(a, "v2", "v1"),
    independent = revision(b, "v3");
  const partial = result(m, [head]);
  assert.deepEqual(
    rows(p).map((r) => r.status),
    ["pending", "pending", "pending"],
  );
  const first = receive(p, partial);
  assert.equal(first.added, 1);
  assert.equal(first.conflicts, 0);
  assert.deepEqual(
    rows(first.project).map((r) => r.status),
    ["pending", "received", "reported"],
  );
  assert.deepEqual(p.received, []);
  const full = result(m, [child, head], [independent]);
  const next = receive(first.project, full);
  assert.equal(next.added, 2);
  assert.equal(next.duplicates, 1);
  const replay = receive(next.project, { ...partial, exportedAt: "2028-01-01T00:00:00.000Z" });
  assert.equal(replay.duplicates, 1);
  assert.equal(replay.added, 0);
  assert.equal(replay.project.received.length, 3);
  assert.equal(rows(replay.project)[1].selected?.revision.id, "v2");
  assert.equal(rows(replay.project)[2].selected?.revision.id, "v3");
  assert.equal(replay.project.reported[b.id], "final");
  const reversed = receive(receive(p, full).project, partial).project;
  assert.deepEqual(
    rows(reversed).map((r) => r.selected?.revision.id),
    [undefined, "v2", "v3"],
  );
});

test("WR3–4 a revising summary follows its own revision tip, regardless of clocks or import order", () => {
  const p = issued();
  const m = p.packages[1];
  const [a, b] = m.tasks;
  const root = revision(a, "v1"),
    next = revision(a, "v2", "v1"),
    other = revision(b, "b");
  const older = result(m, [root], [other]);
  older.items[0].state = "revising";
  older.exportedAt = "2028-01-01T00:00:00.000Z";
  const newer = result(m, [next, root], [other]);
  newer.items[1].state = "revising";
  for (const [one, two] of [
    [newer, older],
    [older, newer],
  ]) {
    const p2 = receive(receive(p, one).project, two).project;
    assert.equal(p2.reported[a.id], "final");
    assert.equal(p2.reported[b.id], "revising");
    assert.equal(rows(p2)[1].selected?.revision.id, "v2");
    assert.equal(exportData(p2).assignments[1].reported, "final");
    assert.match(progressCSV(p2).split("\r\n")[2], /"received","final","2"/);
    assert.equal(p2.reported[p.packages[0].tasks[0].id], undefined);
  }
});

test("WR4 replaying a discarded branch must not transfer its revising state to the selected reply", () => {
  const p = issued();
  const m = p.packages[0],
    task = m.tasks[0];
  const root = revision(task, "v1");
  const left = result(m, [root, revision(task, "left", "v1")]);
  const right = result(m, [root, revision(task, "right", "v1")]);
  left.items[0].state = "revising";
  for (const [one, two] of [
    [left, right],
    [right, left],
  ]) {
    const branched = receive(receive(p, one).project, two).project;
    const key = branched.received.find((r) => r.revision.id === "right")!.recordId;
    const chosen = resolve(branched, task.id, key, "按本人确认选择右支");
    const checked = receive(receive(chosen, right).project, left).project;
    assert.equal(rows(checked)[0].selected?.recordId, key);
    assert.equal(checked.reported[task.id], "final");
  }
});

test("WR4 a delayed to-do summary cannot mark an already returned, disputed task pending", () => {
  const p = issued();
  const m = p.packages[1],
    [a, b] = m.tasks;
  const first = receive(p, result(m, [revision(a, "left")])).project;
  const fork = receive(first, result(m, [revision(a, "right")])).project;
  const delayed = receive(fork, result(m, [], [revision(b, "other")])).project;
  assert.equal(rows(delayed)[1].status, "conflict");
  assert.equal(delayed.reported[a.id], undefined);
  assert.equal(delayed.reported[b.id], "final");
});

test("WR4 missing parents remain unresolved until supplied, disabled assignments remain separate", () => {
  const p = issued();
  const m = p.packages[1];
  const [a, b] = m.tasks;
  p.disabled = [b.id];
  const first = receive(p, result(m, [revision(a, "r2", "r1")], [revision(b, "r3")]));
  assert.equal(first.conflicts, 2);
  assert.deepEqual(
    rows(first.project).map((r) => r.status),
    ["pending", "conflict", "disabled"],
  );
  assert.equal(rows(first.project)[1].selected, undefined);
  assert.throws(() => resolve(first.project, a.id, first.project.received[0].recordId, "父稿不明"));
  assert.throws(() => resolve(first.project, b.id, first.project.received[1].recordId, "暂时停用"));
  const next = receive(first.project, result(m, [revision(a, "r1")]));
  assert.equal(rows(next.project)[1].selected?.revision.id, "r2");
  assert.equal(rows(next.project)[2].selected, undefined);
});

test("WR4 a fork does not block its neighbor. A fresh fork needs review after an explicit choice", () => {
  const p = issued();
  const m = p.packages[1];
  const [a, b] = m.tasks;
  const head = revision(a, "parent");
  const old = receive(p, result(m, [head, revision(a, "left", "parent")]));
  const next = receive(
    old.project,
    result(m, [head, revision(a, "right", "parent")], [revision(b, "other")]),
  );
  assert.equal(next.conflicts, 1);
  assert.equal(rows(next.project)[2].selected?.revision.id, "other");
  const clash = rows(next.project)[1];
  assert.equal(clash.status, "conflict");
  assert.equal(clash.selected, undefined);
  const right = clash.receipts.find((r) => r.revision.id === "right")!.recordId;
  assert.throws(() => resolve(next.project, a.id, right, " "));
  assert.throws(() => resolve(next.project, b.id, right, "无权跨分配"));
  const chosen = resolve(next.project, a.id, right, "按本人说明选用");
  assert.equal(chosen.choices.length, 1);
  assert.equal(rows(chosen)[1].selected?.recordId, right);
  const advanced = receive(
    chosen,
    result(m, [head, revision(a, "right", "parent"), revision(a, "next", "right")]),
  );
  assert.equal(rows(advanced.project)[1].selected?.revision.id, "next");
  const later = receive(advanced.project, result(m, [head, revision(a, "third", "parent")]));
  assert.equal(rows(later.project)[1].status, "conflict");
  assert.deepEqual(later.project.choices, chosen.choices);
});

test("WR4, WR5 same revision ID with different contents keeps the old feedback source pinned and children unresolved", () => {
  const p = issued();
  const m = p.packages[0];
  const task = m.tasks[0];
  const original = revision(task, "same");
  const prior = receive(p, result(m, [original])).project;
  const recordId = prior.received[0].recordId;
  const correction = feedback(prior, { recordId, feedback: "请检查角 2" });
  prior.packages.push(correction);
  const changed = structuredClone(original);
  changed.ring.pairs[0].top.v = 0.2;
  changed.ring.pairs[0].top.source = "manual";
  const replaced = receive(prior, result(m, [changed])).project;
  assert.equal(replaced.received.length, 2);
  assert.equal(rows(replaced)[0].status, "conflict");
  const choice = replaced.received[1].recordId;
  assert.notEqual(choice, recordId);
  const selected = resolve(replaced, task.id, choice, "本人核对电子稿");
  assert.equal(rows(selected)[0].selected?.recordId, choice);
  assert.equal(selected.packages.at(-1)?.tasks[0].source?.recordId, recordId);
  assert.deepEqual(selected.packages.at(-1)?.tasks[0].source?.ring, original.ring);
  const child = receive(selected, result(m, [revision(task, "child", "same")])).project;
  assert.equal(rows(child)[0].status, "conflict");
  assert.throws(() => resolve(child, task.id, child.received[2].recordId, "父稿无法定位"));
  const chooseOriginal = resolve(child, task.id, recordId, "保留能核实的原稿，等待确认后继");
  const row = rows(chooseOriginal)[0];
  assert.equal(row.selected?.recordId, recordId);
  assert.equal(row.status, "conflict");
  assert.match(row.reason!, /后继|ambiguous/i);
});

test("WR5 feedback contains only the intended person's selected version and uses a new assignment", () => {
  const p = issued();
  const m = p.packages[0];
  const task = m.tasks[0];
  const after = receive(p, result(m, [revision(task, "v1")])).project;
  const recordId = after.received[0].recordId;
  const copy = feedback(after, { recordId, feedback: "核对短墙" });
  assert.notEqual(copy.packageId, m.packageId);
  assert.equal(copy.participantId, m.participantId);
  assert.equal(copy.tasks.length, 1);
  assert.equal(copy.tasks[0].assist, task.assist);
  assert.notEqual(copy.tasks[0].id, task.id);
  assert.equal(copy.tasks[0].source?.assignmentId, task.id);
  assert.deepEqual(copy.requires, ["single-room", "manhattan", "feedback"]);
  assert.doesNotMatch(JSON.stringify(copy), /W02|本机/);
  assert.throws(() => feedback(after, { recordId, feedback: " " }));
  assert.throws(() => feedback(after, { recordId: "other", feedback: "核对短墙" }));
  after.packages.push(copy);
  const opened = result(copy, [revision(copy.tasks[0], "corrected")]);
  const unknown = structuredClone(opened);
  delete unknown.items[0].feedbackOpenedAt;
  const prior = receive(after, unknown).project;
  const done = receive(prior, opened).project;
  assert.equal(prior.received.at(-1)?.feedbackOpenedAt, undefined);
  assert.equal(done.received.length, 2);
  assert.equal(rows(done)[0].selected?.revision.id, "v1");
  assert.equal(rows(done).at(-1)?.selected?.feedbackOpenedAt, at);
});

test("WR4 independent files cannot complete a cyclic or foreign parent link", () => {
  const p = issued();
  const m = p.packages[1];
  const [a, b] = m.tasks;
  const pending = receive(
    p,
    result(m, [revision(a, "child", "missing")], [revision(b, "other")]),
  ).project;
  assert.throws(() => receive(pending, result(m, [revision(a, "missing", "child")])), /cycle|环/i);
  assert.throws(
    () => receive(pending, result(m, [revision(a, "bad", "other")])),
    /跨分配|assignment/i,
  );
  assert.throws(
    () => receive(pending, result(m, [], [revision(b, "missing", "other")])),
    /跨分配|assignment/i,
  );
  assert.equal(pending.received.length, 2);
});

test("RV1, WR6, EX5 JSON distinguishes batches, conditions, original clicks, previews and time. CSV has one row per assignment", () => {
  const p = issued();
  const m = p.packages[0];
  const task = m.tasks[0];
  const first = revision(task, "first");
  const input: Ring = structuredClone(first.ring);
  input.pairs[0].bottom.source = "manual";
  input.pairs[0].bottom.v = 0.72;
  const candidate = fit(input);
  assert.ok(candidate.ok);
  first.ring = candidate.ring;
  first.previews = [
    {
      id: "preview1",
      sequence: 5,
      input,
      output: structuredClone(first.ring),
      options: {},
      angle: candidate.angle,
      engine: ENGINE_VERSION,
      actions: ["shown", "accepted"],
    },
  ];
  const second = revision(task, "second", "first");
  second.outcome = "partial";
  second.note = "遮挡";
  second.ring.closed = false;
  second.ring.pairs.at(-1)!.gapAfter = true;
  second.effort.sessions[0].interrupted = true;
  const after = receive(p, result(m, [first, second])).project;
  const [foreign] = issue(p, {
    ...plan,
    assist: false,
    allocations: [{ participantId: "=SUM(2,2)", assetIds: [assetA] }],
  });
  after.packages.push(foreign);
  const view = exportData(after, m.batchId);
  assert.equal(view.assignments.length, 3);
  const row = view.assignments[0];
  assert.equal(row.selectedRecordId, after.received[1].recordId);
  assert.equal(row.versions.length, 2);
  assert.equal(row.versions[0].revision.previews[0].input.pairs[0].bottom.v, 0.72);
  assert.equal(row.versions[0].revision.ring.pairs[0].bottom.v, candidate.ring.pairs[0].bottom.v);
  assert.equal(row.versions[0].assistance.accepted, true);
  assert.equal(row.versions[0].assistance.retainedEndpointIds.includes("bottom0"), true);
  assert.equal(row.versions[0].revision.ring.pairs[0].bottom.original.v, 0.75);
  assert.equal(row.versions[1].revision.effort.sessions[0].interrupted, true);
  assert.doesNotMatch(JSON.stringify(view), /本机|SUM/);
  const csv = progressCSV(after);
  assert.equal(csv.trim().split(/\r?\n/).length, 5);
  assert.match(csv, /'=SUM\(2,2\)/);
  assert.doesNotMatch(csv, /本机|preview1/);
});
