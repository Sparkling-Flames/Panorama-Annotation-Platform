import assert from "node:assert/strict";
import test from "node:test";
import { CLOCK, INTERACTION, RELEASE } from "../contracts.ts";
import type { Asset, IssuePlan, Job, Manifest, Result, Revision } from "../contracts.ts";
import type { Project } from "./model.ts";
import type { Endpoint, Ring } from "../model.ts";
import { ENGINE_VERSION, fit } from "../geometry/index.ts";
import { ceiling } from "../geometry/level.ts";
import { validateManifest, validateResult } from "../validation/index.ts";
import { requirements, responseContext } from "../validation/manifest.ts";
import {
  consent,
  createWork,
  current,
  finish,
  resultFor,
  revise,
  saveDraft,
} from "../core/work.ts";
import { exportData, feedback, issue, progressCSV, receive, resolve, rows } from "./index.ts";
import { summarizeImports } from "./receive.ts";
import { compare } from "../consensus/index.ts";

test("ED6 零点 OOS 与门洞分别回收，不混入标注方式和几何投票", () => {
  const p = issued();
  const m = p.packages[0];
  const w = consent(createWork(m));
  const report = { kind: "oos", reason: "curved" } as const;
  const done = finish(w, { report, note: "" });
  const result = validateResult(resultFor(done), m);
  const received = receive(p, result).project;
  const [r] = rows(received);
  assert.deepEqual(r.selected!.revision.report, report);
  assert.equal(r.selected!.revision.ring.pairs.length, 0);
  const group = compare(rows(received), m.tasks[0].taskId);
  assert.equal(group.N, 0);
  assert.ok(group.excluded.some((x) => x.code === "oos"));
  const next = finish(revise(done), { report: { kind: "doorway" }, note: "门框" });
  const updated = receive(received, validateResult(resultFor(next), m)).project;
  assert.deepEqual(
    rows(updated)[0].receipts.map((x) => x.revision.report),
    [report, { kind: "doorway" }],
  );
  assert.match(progressCSV(updated), /doorway/);
  assert.throws(() => finish(w, { report: { kind: "oos", reason: "other" }, note: " " }), /note/);
  result.items[0].revisions[0].outcome = "complete";
  assert.throws(() => validateResult(result, m), /report/);
});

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
        ...responseContext(task, m),
        state: groups[i]?.length ? "final" : "pending",
        revisions: groups[i] ?? [],
        ...(task.source ? { feedbackOpenedAt: at } : {}),
      })),
    },
    validateManifest(m),
  );
}

test("WR4 新单房回件核验原条件，旧包重发保留原规则", () => {
  const [pack] = issue(blank(), { ...plan, level: true });
  const reply = (m: Manifest) => {
    const w = consent(createWork(validateManifest(m)));
    const draft = current(w).draft!;
    const ring = revision(m.tasks[0], "first").ring;
    const saved = saveDraft(w, w.selected, { ...draft, drawing: { ...draft.drawing, ring } });
    return resultFor(finish(saved));
  };
  const altered = structuredClone(pack);
  altered.tasks[0].purpose = "trial";
  assert.throws(() => validateResult(reply(altered), pack), /policy/);
  const legacy = { ...pack, requires: pack.requires.filter((x) => x !== "policy-1") };
  const old = reply(legacy);
  assert.equal(validateResult(old, legacy).items[0].policy, undefined);
  assert.throws(() => validateResult(old, pack), /policy/);
  const fresh = reply(pack);
  assert.equal(fresh.items[0].policy?.level, true);
  delete fresh.items[0].policy!.level;
  assert.throws(() => validateResult(fresh, pack), /policy/);
});

test("ED9 paired depth stays out of manual packages and cannot be swapped across images", () => {
  const p = blank(),
    a = p.assets[0];
  a.width = 4096;
  a.height = 2048;
  a.mime = "image/png";
  a.file = "media/" + a.id + ".png";
  const depthId = crypto.randomUUID();
  a.depth = {
    id: depthId,
    file: "media/" + depthId + ".png",
    bytes: 120,
    width: 4096,
    height: 2048,
    mime: "image/png",
    photo: a.id,
    encoding: "s2d3d-ray512",
  };
  const [manual] = issue(p, { ...plan, assist: false });
  assert.equal(manual.tasks[0].depth, undefined);
  assert.throws(() => issue(p, { ...plan, withDepth: true }));
  const [m] = issue(p, { ...plan, allocations: [plan.allocations[0]], withDepth: true });
  assert.deepEqual(validateManifest(m).tasks[0].depth, a.depth);
  assert.ok(m.requires.includes("depth-1"));
  m.tasks[0].depth!.photo = assetB;
  assert.throws(() => validateManifest(m));
});
test("MA9 revisions require the matching accepted fit and an enabled task", () => {
  const [m] = issue(blank(), { ...plan, level: true });
  const r = revision(m.tasks[0], "high");
  const input = r.ring;
  input.pairs[0].bottom.source = "manual";
  input.pairs[0].bottom.v = 0.746;
  const options = { method: "straighten" as const };
  const base = fit(input, options);
  assert.ok(base.ok);
  r.ring = ceiling(base.ring, 1.9);
  r.previews = [
    {
      id: "fit",
      input,
      options,
      angle: base.angle,
      output: base.ring,
      actions: ["shown", "accepted"],
      engine: ENGINE_VERSION,
      sequence: 5,
    },
    {
      id: "level",
      input: base.ring,
      options: { level: { from: "fit", height: 1.9 } },
      angle: base.angle,
      output: r.ring,
      actions: ["shown", "accepted"],
      engine: ENGINE_VERSION,
      sequence: 6,
    },
  ];
  assert.ok(result(m, [r]));
  assert.throws(() => validateManifest({ ...m, requires: ["single-room", "manhattan"] }));
  r.previews[0].actions.push("undone");
  assert.throws(() => result(m, [r]));
  r.previews[0].actions.pop();
  delete m.tasks[0].level;
  m.requires = requirements(m.tasks);
  assert.throws(() => result(m, [r]));
});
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
  assert.deepEqual(a.requires, ["single-room", "manhattan", "policy-1"]);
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
  assert.deepEqual(manual.requires, ["single-room", "policy-1"]);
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

test("WR4: reselecting an earlier record drops the successor's progress", () => {
  const p = issued();
  const m = p.packages[0],
    task = m.tasks[0];
  const reply = result(m, [revision(task, "v1"), revision(task, "v2", "v1")]);
  reply.items[0].state = "revising";
  const current = receive(p, reply).project;
  const earlier = resolve(current, task.id, current.received[0].recordId, "保留首稿");
  assert.equal(exportData(earlier).assignments[0].reported, undefined);
  assert.equal(current.reported[task.id], "revising");
});

test("WR4 replaying a discarded branch must not transfer its revising state to the selected reply", () => {
  const p = issued();
  const m = p.packages[0],
    task = m.tasks[0];
  const root = revision(task, "v1");
  const left = result(m, [root, revision(task, "left", "v1")]);
  const right = result(m, [root, revision(task, "right", "v1")]);
  left.items[0].state = "revising";
  const both = result(m, [root, left.items[0].revisions[1], right.items[0].revisions[1]]);
  both.items[0].state = "revising";
  for (const [one, two] of [
    [left, right],
    [right, left],
  ]) {
    const branched = receive(receive(p, one).project, two).project;
    const key = branched.received.find((r) => r.revision.id === "right")!.recordId;
    const chosen = resolve(branched, task.id, key, "按本人确认选择右支");
    assert.equal(receive(chosen, both).project.reported[task.id], undefined);
    const checked = receive(receive(chosen, right).project, left).project;
    assert.equal(rows(checked)[0].selected?.recordId, key);
    assert.equal(checked.reported[task.id], "final");
    const paused = { ...checked, disabled: [task.id] };
    const replayed = receive(paused, left).project;
    assert.equal(rows(replayed)[0].status, "disabled");
    assert.deepEqual(replayed.reported, checked.reported);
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

test("WR4 批次待查按最终分配去重，补齐父版后保留逐文件记录", () => {
  const p = issued();
  const m = p.packages[0];
  const task = m.tasks[0];
  const batch = (start: Project, ...revisions: Revision[]) => {
    let project = start;
    const list = revisions.map((r) => {
      const { project: next, ...report } = receive(project, result(m, [r]));
      project = next;
      return { file: r.id, ...report };
    });
    return { details: list.map((r) => r.conflicts), totals: summarizeImports(project, list) };
  };
  const forks = batch(p, ...["a", "b", "c"].map((id) => revision(task, id)));
  const other = p.packages[1];
  const old = receive(p, result(other, [revision(other.tasks[0], "old", "missing")])).project;
  const late = batch(old, revision(task, "child", "parent"), revision(task, "parent"));
  assert.deepEqual(forks.details, [0, 1, 1]);
  assert.deepEqual(late.details, [1, 0]);
  assert.deepEqual(
    [forks.totals, late.totals],
    [
      { added: 3, duplicates: 0, conflicts: 1 },
      { added: 2, duplicates: 0, conflicts: 0 },
    ],
  );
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
  const reused = receive(
    chosen,
    result(m, [head, revision(a, "right", "parent"), revision(a, "left", "right")]),
  );
  assert.equal(reused.conflicts, 1);
  assert.equal(rows(reused.project)[1].selected, undefined);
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
  assert.deepEqual(copy.requires, ["single-room", "manhattan", "feedback", "policy-1"]);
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
  assert.equal(row.annotationMethod, "tools");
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

const doorway: IssuePlan = {
  ...plan,
  allocations: ["W01", "W02"].map((participantId) => ({ participantId, assetIds: [assetA] })),
  spaces: {
    kind: "doorway",
    targets: [
      { label: "浴室", anchor: { u: 0.99, v: 0.5 } },
      { label: "走廊", anchor: { u: 0.37, v: 0.52 } },
    ],
  },
};

test("WR4 spaces-1 binds each returned policy and the exact feedback source to the issued manifest", () => {
  const p = blank();
  const [issued] = (p.packages = issue(p, { ...doorway, purpose: "trial" }));
  function respond(packet: Manifest) {
    const w = consent(createWork(validateManifest(packet)));
    const draft = current(w).draft!;
    const task = packet.tasks[0];
    const ring = task.source?.ring ?? revision(task, "trial").ring;
    ring.closure = {
      groupId: task.space!.groupId,
      from: "corner0",
      to: "corner1",
      evidence: "inferred",
    };
    const saved = saveDraft(w, w.selected, {
      ...draft,
      drawing: { ...draft.drawing, ring },
      note: "门槛遮挡，按墙脚延长线封口",
    });
    return resultFor(finish(saved));
  }
  for (const change of [
    { purpose: "formal" },
    { assist: false },
    { target: "其他房间" },
    { instruction: "不同说明" },
  ]) {
    const altered = structuredClone(issued);
    for (const j of altered.tasks) Object.assign(j, change);
    altered.requires = requirements(altered.tasks);
    const file = respond(altered);
    assert.throws(() => validateResult(file, issued), /policy/);
  }
  const received = receive(p, validateResult(respond(issued), issued)).project;
  const rework = feedback(received, { recordId: received.received[0].recordId, feedback: "补画" });
  validateResult(respond(rework), rework);
  for (const key of ["assignmentId", "revisionId", "recordId"] as const) {
    const altered = structuredClone(rework);
    altered.tasks[0].source![key] = "different";
    const file = respond(altered);
    assert.throws(() => validateResult(file, rework), /source/);
  }
});

test("Spaces · issue stable, complete groups on one image across packages and batches", () => {
  const p = blank();
  const [first, second] = (p.packages = issue(p, doorway));
  assert.equal(first.tasks.length, 2);
  assert.ok(first.requires.includes("spaces-1"));
  const [a, b] = first.tasks;
  assert.deepEqual(
    first.tasks.map((t) => t.space?.key),
    ["A", "B"],
  );
  assert.notEqual(a.taskId, b.taskId);
  assert.equal(a.space!.groupId, b.space!.groupId);
  const [later] = issue(p, {
    ...doorway,
    allocations: [{ participantId: "W03", assetIds: [assetA] }],
  });
  for (const other of [second, later]) {
    assert.deepEqual(
      other.tasks.map((t) => t.taskId),
      [a.taskId, b.taskId],
    );
    assert.deepEqual(other.tasks[1].space, b.space);
    assert.notEqual(other.tasks[0].id, a.id);
  }
  validateManifest(first);
  assert.throws(() => validateManifest({ ...first, tasks: [a] }));
  assert.throws(() => validateManifest({ ...first, tasks: [a, { ...b, space: a.space }] }));
  assert.throws(() => issue(p, { ...doorway, allocations: plan.allocations }));
  const [candidate] = issue(p, {
    ...doorway,
    spaces: {
      kind: "candidate",
      targets: [...doorway.spaces!.targets, { label: "前厅", anchor: { u: 0.2, v: 0.6 } }],
    },
  });
  assert.deepEqual(
    validateManifest(candidate).tasks.map((t) => t.space?.key),
    ["A", "B", "C"],
  );
  assert.notEqual(candidate.tasks[0].space!.groupId, a.space!.groupId);
});

test("Spaces · bind threshold to its side, reject duplicate footprints, return only one side for rework", () => {
  const p = blank();
  const [m] = (p.packages = issue(p, doorway));
  const [a, b] = m.tasks;
  const left = revision(a, "left");
  assert.throws(() => result(m, [left]), /封口|threshold/i);
  for (const outcome of ["partial", "unable"] as const) {
    assert.throws(() => result(m, [{ ...left, outcome, note: "门槛遮挡" }]), /闭合|closed/i);
  }
  left.ring.closure = {
    groupId: a.space!.groupId,
    from: "corner0",
    to: "corner1",
    evidence: "visible",
  };
  const invalid = structuredClone(left);
  Object.assign(invalid.ring.closure!, { evidence: "uncertain" });
  assert.throws(() => result(m, [invalid]), /封口|closure/i);
  const right = revision(b, "right");
  right.ring.pairs.reverse();
  right.ring.closure = { ...left.ring.closure, from: "corner1", to: "corner0" };
  assert.throws(() => result(m, [left], [right]), /重复|同一轮廓|identical/i);
  const file = result(m, [left]);
  const next = receive(p, file).project;
  assert.throws(() => receive(next, result(m, [], [right])), /重复|同一轮廓|identical/i);
  const rework = feedback(next, { recordId: next.received[0].recordId, feedback: "核对浴室" });
  assert.deepEqual(
    validateManifest(rework).tasks.map((t) => t.space),
    [a.space],
  );
  const unfinished = structuredClone(rework);
  unfinished.tasks[0].source!.ring.closed = false;
  assert.throws(() => validateManifest(unfinished), /闭合|close/i);
  file.items[0].space = b.space;
  assert.throws(() => validateResult(file, m));
  left.ring.closure.groupId = "wrong";
  assert.throws(() => result(m, [left]));
});

test("DR2: splitting a straight wall cannot turn a repeated footprint into a second room", () => {
  const [m] = issue(blank(), doorway);
  const [a, b] = m.tasks;
  function draw(job: Job, floor: number[][]) {
    const answer = revision(job, "side" + job.space!.key);
    answer.ring.pairs = floor.map(([x, z], i) => {
      const u = 0.5 + Math.atan2(x, -z) / (2 * Math.PI);
      const bottom = 0.5 + Math.atan2(1, Math.hypot(x, z)) / Math.PI;
      const point = (id: string, v: number): Endpoint => ({
        id: id + i,
        u,
        v,
        source: "click",
        original: { u, v },
      });
      return { id: "p" + i, top: point("t", 1 - bottom), bottom: point("b", bottom) };
    });
    answer.ring.closure = {
      groupId: job.space!.groupId,
      from: "p0",
      to: "p1",
      evidence: "visible",
    };
    return answer;
  }
  const left = draw(a, [
    [-1, 0],
    [1, 0],
    [1, -2],
    [-1, -2],
  ]);
  const right = draw(b, [
    [-1, 0],
    [1, 0],
    [1, -2],
    [0, -2],
    [-1, -2],
  ]);
  const original = structuredClone([left, right]);
  assert.throws(() => result(m, [left], [right]), /同一轮廓|identical/i);
  assert.deepEqual([left, right], original);
  // Start on the split point itself and trace the room in reverse.
  right.ring.pairs.reverse();
  right.ring.pairs.push(right.ring.pairs.shift()!);
  right.ring.closure = { ...right.ring.closure!, from: "p1", to: "p0" };
  assert.throws(() => result(m, [left], [right]), /同一轮廓|identical/i);
  const notch = draw(b, [
    [-1, 0],
    [1, 0],
    [1, -2],
    [0, -2 + 1e-7],
    [-1, -2],
  ]);
  assert.doesNotThrow(() => result(m, [left], [notch]));
  // A small angle on a long wall can still exceed the positional tolerance.
  const wide = draw(a, [
    [-1, 0],
    [1, 0],
    [32, -2],
    [-32, -2],
  ]);
  const shallow = draw(b, [
    [-1, 0],
    [1, 0],
    [32, -2],
    [0, -2 + 1.5e-8],
    [-32, -2],
  ]);
  assert.doesNotThrow(() => result(m, [wide], [shallow]));
});
