import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { ProjectFile } from "./project.ts";
import { restoreCopy, snapshot, storage } from "./snapshots.ts";
import { PNG } from "pngjs";
import jpeg from "jpeg-js";
import type { IssuePlan } from "../contracts.ts";
import {
  consent,
  createWork,
  current,
  finish,
  resultFor,
  saveDraft,
  select,
} from "../core/work.ts";
import { accept, commit, recordPreview } from "../core/history.ts";
import { addPair, closeRing, edgeRef, setClosure } from "../editor/editing.ts";
import { ENGINE_VERSION, fit, unproject } from "../geometry/index.ts";
import { handleProject } from "../main/projectEngine.ts";
import { readJson, readPackage } from "../media/index.ts";
import { checkDecisions } from "../project/decisions.ts";
import { atReview } from "../project/model.ts";
import { compare } from "../consensus/index.ts";
import { rows } from "../project/index.ts";
import { WorkFile } from "./worker.ts";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(import.meta.dirname, ".project-files-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 4 }));
  const project = join(dir, "研究.panoproj");
  const src = join(dir, "素材");
  const outgoing = join(dir, "发放");
  mkdirSync(src);
  mkdirSync(outgoing);
  const sameName = "仅研究者可见.png";
  const a = join(src, sameName);
  const b = join(dir, sameName);
  const bad = join(src, "损坏.jpg");
  const png = new PNG({ width: 256, height: 128 });
  png.data.fill(170);
  writeFileSync(a, PNG.sync.write(png));
  writeFileSync(b, jpeg.encode(png).data);
  writeFileSync(bad, "unreadable");
  return { dir, project, src, outgoing, a, b, bad };
}

test("EX6 changing the data root preserves recent paths and forgetting never deletes a project", async (t) => {
  const { ProjectLibrary } = await import("./library.ts");
  const { dir, project, src } = fixture(t);
  ProjectFile.create(project, "原项目").close();
  const library = new ProjectLibrary(dir);
  library.remember(project);
  library.remember(project);
  library.changeRoot(src);
  const again = new ProjectLibrary(dir);
  assert.deepEqual(again.settings, { root: src, recent: [project] });
  again.forget(project);
  assert.deepEqual(again.settings.recent, []);
  ProjectFile.open(project).close();
});

test("EX6 autosaves keep five independent copies, restore without overwriting and isolate failures", (t) => {
  const { dir, project, a, bad } = fixture(t);
  const send = (action: string, paths: string[] = [], data?: unknown, backupRoot = dir) =>
    handleProject({ action, paths, data, backupRoot });
  send("create", [project], "本机项目");
  try {
    for (let i = 0; i < 6; i++) send("addImages", [a]);
    const usage = send("storage");
    assert.ok(usage && "snapshots" in usage);
    assert.equal(usage.snapshots.length, 5);
    const restored = join(dir, "恢复.panoproj");
    send("restoreCopy", [restored], usage.snapshots[0].file);
    assert.throws(() => send("restoreCopy", [restored], usage.snapshots[1].file));
    const copy = ProjectFile.open(restored);
    assert.equal(copy.state.assets.length, 6);
    copy.close();
    const result = send("addImages", [a], undefined, bad);
    assert.ok(result && "warning" in result && result.warning);
    assert.equal(result.project.assets.length, 7);
    assert.throws(() => send("restoreCopy", [project], "../bad"));
    send("qualityStep");
    assert.throws(() => send("backup", [restored]));
    const report = join(dir, "质量.json");
    assert.deepEqual(send("quality", [report]), { saved: report });
    const manual = join(dir, "手工备份.panoproj");
    assert.deepEqual(send("backup", [manual]), { saved: manual });
    const backup = ProjectFile.open(manual);
    assert.equal(backup.state.assets.length, 7);
    backup.close();
    send("close");
    send("open", [restored]);
    const other = send("storage");
    assert.ok(other && "snapshots" in other);
    assert.equal(other.snapshots.length, 0);
  } finally {
    send("close");
  }
});

function plan(assetId: string): IssuePlan {
  return {
    notice: "试标，单独交回结果文件",
    purpose: "trial",
    target: "厨房",
    instruction: "",
    assist: true,
    allocations: [
      { participantId: "W-01", assetIds: [assetId] },
      { participantId: "W-02", assetIds: [assetId] },
    ],
  };
}

test("RV6 原始 GT 按全名和尺寸原子导入，重开仍可对照且不随任务下发", (t) => {
  const { dir, project, a, b, outgoing } = fixture(t);
  const file = join(dir, "gt.json");
  const gt = {
    source: "dataset/room-42",
    corners: [0.99, 0.23, 0.48, 0.73].map((u) => [u, 0.25, u, 0.75]),
  };
  const entry = { name: basename(a), width: 256, height: 128, ...gt };
  const saved = ProjectFile.create(project, "GT");
  try {
    const [asset] = saved.addImages([a]).added;
    const load = (...entries: unknown[]) => {
      writeFileSync(file, JSON.stringify(entries));
      return saved.addGT(file);
    };
    assert.throws(() => load(entry, { ...entry, width: 512 }), /GT/);
    assert.throws(() => load({ ...entry, corners: gt.corners.map(() => [1, 0, 1, 0]) }), /GT/);
    assert.throws(() => load({ ...entry, corners: [[0, 0.2, 0, 0.3], ...gt.corners] }), /GT/);
    assert.equal(saved.state.groundTruth, undefined);
    assert.equal(load(entry), 1);
    assert.equal(load(entry), 0);
    assert.throws(() => load({ ...entry, source: "different" }), /GT/);
    saved.addImages([b]);
    assert.throws(() => load(entry), /GT/);
    const [task] = saved.issue(plan(asset.id), outgoing);
    assert.ok(!JSON.stringify(readPackage(task).manifest).includes(gt.source));
  } finally {
    saved.close();
  }
  const copy = ProjectFile.open(project);
  try {
    assert.deepEqual(copy.state.groundTruth, { [copy.state.assets[0].id]: gt });
  } finally {
    copy.close();
  }
});

// Exercise the same workspace, preview, revision and export path as the desktop annotator.
function submit(dir: string, taskFile: string, name: string, partial = false) {
  const resultPath = join(dir, name + ".panoresult");
  const worker = WorkFile.import(join(dir, name), taskFile);
  try {
    const work = consent(worker.state);
    const draft = current(work).draft!;
    if (!partial && !work.manifest.tasks[0].source) {
      const pairs = [0.125, 0.375, 0.625, 0.875].map((u, i) => {
        const endpoint = (id: string, v: number) => ({
          id: id + i,
          u,
          v,
          original: { u, v },
          source: "click" as const,
        });
        return {
          id: "corner" + i,
          top: endpoint("t", 0.25),
          bottom: endpoint("b", i ? 0.75 : 0.72),
        };
      });
      const drawn = commit(draft.drawing, { ...draft.drawing.ring, closed: true, pairs });
      const candidate = fit(drawn.ring);
      assert.ok(candidate.ok);
      const preview = recordPreview(drawn, {}, candidate, ENGINE_VERSION, true);
      draft.drawing = accept(preview, preview.previews[0].id, true);
    }
    const saved = saveDraft(work, work.selected, {
      ...draft,
      outcome: partial ? "partial" : "complete",
      note: partial ? "遮挡" : "",
    });
    worker.commit(finish(saved));
    worker.export(resultPath);
  } finally {
    worker.close();
  }
  return resultPath;
}

test("EX2–5 WR3–5 MA4 RV1 real project → worker → project roundtrip and restored backup", (t) => {
  const { dir, project, src, outgoing, a, b, bad } = fixture(t);
  const db = ProjectFile.create(project, "独立试标");
  const backup = join(dir, "迁移备份.panoproj");
  let imageId: string;
  try {
    assert.equal(db.path, project);
    assert.throws(() => ProjectFile.create(project, "不能覆盖"));
    const imported = db.addImages([a, bad, b]);
    assert.equal(imported.added.length, 2);
    assert.equal(imported.errors.length, 1);
    assert.match(imported.errors[0], /损坏.jpg/);
    const [one, two] = imported.added;
    imageId = one.id;
    assert.notEqual(one.id, two.id);
    assert.equal(one.name, two.name);
    assert.equal(two.mime, "image/jpeg");
    const bytes = readFileSync(a);
    renameSync(src, join(dir, "移动原图"));
    assert.deepEqual(db.image(one.id)?.bytes, bytes);
    assert.equal(db.image("unknown"), undefined);
    const [alice, bob] = db.issue(plan(one.id), outgoing);
    assert.ok(isAbsolute(alice) && isAbsolute(bob));
    const own = readPackage(alice);
    assert.deepEqual(own.manifest, db.state.packages[0]);
    assert.deepEqual(own.images.get(one.file), bytes);
    assert.doesNotMatch(JSON.stringify(own.manifest), /W-02|仅研究者可见|独立试标/);
    const sentAgain = db.resend(db.state.packages[0].packageId, outgoing);
    assert.notEqual(sentAgain, alice);
    assert.deepEqual(readPackage(sentAgain), own);
    assert.equal(db.state.packages.length, 2);
    const first = submit(dir, alice, "甲");
    const wrong = join(dir, "其他人.panoresult");
    writeFileSync(wrong, JSON.stringify({ ...(readJson(first) as object), participantId: "W-02" }));
    const [err, ok, repeat] = db.receive([wrong, first, first]);
    assert.equal(err.file, basename(wrong));
    assert.ok(err.error);
    assert.deepEqual(err.conflictIds, []);
    assert.equal(ok.added, 1);
    assert.equal(repeat.duplicates, 1);
    const unchanged = db.state;
    db.receive([first]);
    assert.equal(db.state, unchanged, "duplicate import must not rotate backups");
    const prior = rows(db.state)[0].selected!;
    assert.deepEqual(prior.revision.previews[0].actions, ["shown", "accepted"]);
    const again = db.feedback({ recordId: prior.recordId, feedback: "复核短墙" }, outgoing);
    assert.equal(db.receive([submit(dir, again, "返工")])[0].added, 1);
    const clash = db.receive([submit(dir, sentAgain, "并行", true)]);
    assert.equal(clash[0].conflicts, 1);
    const task = db.state.packages[0].tasks[0];
    assert.deepEqual(clash[0].conflictIds, [task.id]);
    db.resolve(task.id, prior.recordId, "首版保留短墙");
    assert.equal(rows(db.state)[0].selected?.recordId, prior.recordId);
    const other = db.state.packages[1].tasks[0];
    db.disable(other.id, true);
    assert.equal(db.receive([submit(dir, bob, "乙", true)])[0].conflicts, 1);
    assert.equal(rows(db.state)[1].status, "disabled");
    db.disable(other.id, false);
    assert.equal(rows(db.state)[1].selected?.revision.outcome, "partial");
    const json = join(dir, "个人.json"),
      csv = join(dir, "进度.csv");
    db.export(json, "json", db.state.packages[0].batchId);
    db.export(csv, "csv");
    assert.equal((readJson(json) as { assignments: unknown[] }).assignments.length, 2);
    assert.equal(readFileSync(csv, "utf8").trim().split(/\r?\n/).length, 4);
    db.export(csv, "csv", db.state.packages[0].batchId);
    assert.throws(() => db.export(csv, "csv", ""), /Unknown batch/);
    assert.equal(readFileSync(csv, "utf8").trim().split(/\r?\n/).length, 3);
    assert.throws(() => db.export(project, "csv"));
  } finally {
    db.close();
  }
  copyFileSync(project, backup);
  const restored = ProjectFile.open(backup);
  try {
    assert.ok(restored.image(imageId));
    assert.equal(restored.state.received.length, 4);
    assert.equal(restored.state.choices.length, 1);
    assert.equal(rows(restored.state)[0].selected?.revision.outcome, "complete");
    assert.ok(rows(restored.state)[2].selected?.feedbackOpenedAt);
  } finally {
    restored.close();
  }
});

test("DR2/WR4 启用、改选和恢复项目都不能把同一轮廓算作两室", (t) => {
  const { dir, project, a, outgoing } = fixture(t);
  const db = ProjectFile.create(project, "门洞");
  const duplicate = /同一轮廓|Identical room/i;
  let wrong: string;
  try {
    const request = plan(db.addImages([a]).added[0].id);
    request.spaces = {
      kind: "doorway",
      targets: [
        { label: "餐厅", anchor: { u: 0.5, v: 0.5 } },
        { label: "厨房", anchor: { u: 0, v: 0.5 } },
      ],
    };
    db.issue(request, outgoing);
    const m = db.state.packages[0];
    const [left, right] = m.tasks;
    function send(id: string, z: number) {
      const w = select(consent(createWork(m)), id);
      const draft = current(w).draft!;
      let ring = draft.drawing.ring;
      for (const [x, depth] of [
        [-1, 0],
        [1, 0],
        [1, z],
        [-1, z],
      ]) {
        const { top, bottom } = unproject(x, depth, 2);
        ring = addPair(ring, top, bottom);
      }
      ring = setClosure(
        closeRing(ring),
        edgeRef(ring, ring.pairs[0].id)!,
        left.space!.groupId,
        "visible",
      );
      const saved = saveDraft(w, id, { ...draft, drawing: commit(draft.drawing, ring) });
      const path = join(dir, id + z + ".panoresult");
      writeFileSync(path, JSON.stringify(resultFor(finish(saved))));
      return db.receive([path])[0];
    }
    assert.equal(send(left.id, -2).added, 1);
    db.disable(left.id, true);
    assert.equal(send(right.id, -2).added, 1);
    wrong = db.state.received[1].recordId;
    assert.throws(() => db.disable(left.id, false), duplicate);
    assert.deepEqual(db.state.disabled, [left.id]);
    assert.equal(send(right.id, 2).conflicts, 1);
    db.disable(left.id, false);
    assert.throws(() => db.resolve(right.id, wrong, "与餐厅相同"), duplicate);
    assert.equal(db.state.choices.length, 0);
    db.resolve(right.id, db.state.received[2].recordId, "厨房在门槛另一侧");
  } finally {
    db.close();
  }
  const restored = ProjectFile.open(project);
  try {
    assert.equal(restored.state.received.length, 3);
    assert.equal(rows(restored.state)[1].selected?.recordId, restored.state.received[2].recordId);
  } finally {
    restored.close();
  }
  const sql = new DatabaseSync(project);
  sql.prepare("UPDATE workspace SET data=json_set(data, '$.choices[0].recordId', ?)").run(wrong);
  sql.close();
  assert.throws(() => ProjectFile.open(project).close(), duplicate);
});

test("EX7 local replays cannot be republished or used as feedback sources", (t) => {
  const { dir, project, a, outgoing } = fixture(t);
  const db = ProjectFile.create(project, "回放与试画");
  try {
    const [asset] = db.addImages([a]).added;
    const [first] = db.issue({ ...plan(asset.id), assist: false }, outgoing);
    db.receive([submit(dir, first, "历史", true)]);
    const [replay, live] = db.state.packages;
    const { recordId, consent, revision } = db.state.received[0];
    replay.notice.version = consent.version = "LOCAL-REPLAY-NO-HUMAN-CONSENT-IMPORT-TIME-ONLY";
    revision.program = "历史转换-v2.1-manual";
    const files = readdirSync(outgoing);
    assert.throws(() => db.resend(replay.packageId, outgoing), /回放/);
    assert.throws(() => db.feedback({ recordId, feedback: "核对" }, outgoing), /回放/);
    assert.deepEqual(readdirSync(outgoing), files);
    assert.equal(db.state.packages.length, 2);
    assert.deepEqual(readPackage(db.resend(live.packageId, outgoing)).manifest, live);
  } finally {
    db.close();
  }
});

test("EX3 failed registration rolls back the entire batch, leaves no stray files and preserves prior output", (t) => {
  const { project, a, outgoing } = fixture(t);
  const db = ProjectFile.create(project, "写入失败");
  const id = db.addImages([a]).added[0].id;
  db.close();
  const kept = join(outgoing, "已有.panotask");
  writeFileSync(kept, "keep");
  const sql = new DatabaseSync(project);
  sql.exec(
    "CREATE TRIGGER deny_update BEFORE UPDATE ON workspace BEGIN SELECT RAISE(ABORT,'write denied'); END;",
  );
  sql.close();
  const reopened = ProjectFile.open(project);
  try {
    assert.throws(() => reopened.issue(plan(id), outgoing), /write denied/);
    assert.deepEqual(reopened.state.packages, []);
    assert.deepEqual(readdirSync(outgoing), [basename(kept)]);
    assert.equal(readFileSync(kept, "utf8"), "keep");
  } finally {
    reopened.close();
  }
});

test("EX4–5 malformed project snapshots and missing image blobs cannot replace a valid project", (t) => {
  const { dir, project, a, outgoing } = fixture(t);
  const db = ProjectFile.create(project, "完整项目");
  const id = db.addImages([a]).added[0].id;
  db.issue(plan(id), outgoing);
  db.close();
  const bad = join(dir, "损坏项目.panoproj");
  for (const mutation of [
    "DELETE FROM media",
    "UPDATE workspace SET data = json_set(data, '$.packages[0].projectId','other')",
    "UPDATE workspace SET data = json_set(data, '$.packages[0].tasks[0].media.bytes',99999)",
    "UPDATE workspace SET data = json_set(data, '$.disabled',json_array('missing'))",
  ]) {
    copyFileSync(project, bad);
    const sql = new DatabaseSync(bad);
    sql.exec(mutation);
    sql.close();
    assert.throws(() => ProjectFile.open(bad));
  }
  const healthy = handleProject({ action: "open", paths: [project] });
  try {
    assert.ok(healthy && "project" in healthy && healthy.project);
    assert.equal(healthy.project.packages.length, 2);
    const assignmentId = healthy.project.packages[0].tasks[0].id;
    handleProject({ action: "disable", data: { assignmentId, disabled: true } });
    assert.throws(() => handleProject({ action: "disable", data: { assignmentId } }));
    const paths = [join(dir, "拒绝导出.json")];
    assert.throws(() => handleProject({ action: "json", paths, data: {} }), /Unknown batch/);
  } finally {
    handleProject({ action: "close" });
  }
});

test("WR4 a damaged backup with a cross-file revision cycle is rejected on opening", (t) => {
  const { dir, project, outgoing, a } = fixture(t);
  const db = ProjectFile.create(project, "循环修订");
  const asset = db.addImages([a]).added[0];
  const [pack] = db.issue(plan(asset.id), outgoing);
  db.receive([submit(dir, pack, "循环")]);
  const snapshot = structuredClone(db.state);
  db.close();
  const original = snapshot.received[0];
  const child = structuredClone(original);
  child.recordId = "another-record";
  child.revision.id = "later-version";
  child.revision.parentId = original.revision.id;
  original.revision.parentId = child.revision.id;
  snapshot.received.push(child);
  const sql = new DatabaseSync(project);
  sql.prepare("UPDATE workspace SET data=?").run(JSON.stringify(snapshot));
  sql.close();
  assert.throws(() => ProjectFile.open(project).close(), /cycle|环/i);
});

test("EX3–4 a corrupt second image aborts the whole issue and removes earlier files", (t) => {
  const { dir, project, outgoing, a, b } = fixture(t);
  const db = ProjectFile.create(project, "图片不完整");
  const [first, second] = db.addImages([a, b]).added;
  snapshot(db, dir);
  db.close();
  const sql = new DatabaseSync(project);
  sql.prepare("UPDATE media SET data=zeroblob(length(data)) WHERE id=?").run(second.id);
  sql.close();
  const reopened = ProjectFile.open(project);
  try {
    const batch = plan(first.id);
    batch.allocations[1].assetIds = [second.id];
    assert.throws(() => reopened.issue(batch, outgoing), /JPEG|PNG/);
    assert.deepEqual(readdirSync(outgoing), []);
    assert.deepEqual(reopened.state.packages, []);
    assert.throws(() => snapshot(reopened, dir), /JPEG|PNG/);
    assert.equal(storage(reopened, dir).snapshots.length, 1);
  } finally {
    reopened.close();
  }
  const dest = join(dir, "坏副本.panoproj");
  assert.throws(() => restoreCopy(project, dest), /JPEG|PNG/);
  assert.ok(!readdirSync(dir).includes(basename(dest)));
});

test("RV5 保存未决和参考副本，历史分母、同号异稿及墙证据在重开后可复算", (t) => {
  const { dir, project, a, outgoing } = fixture(t);
  const db = ProjectFile.create(project, "冻结复核");
  const base = plan(db.addImages([a]).added[0].id);
  base.allocations.push({ ...base.allocations[0], participantId: "W-03" });
  const files = db.issue(base, outgoing).map((file, i) => submit(dir, file, "W" + i));
  db.receive(files.slice(0, 2));
  const taskId = db.state.packages[0].tasks[0].taskId;
  const request = {
    taskId,
    filter: {},
    reviewer: "R1",
    reason: "第三人未交，保留未决",
    adjustments: [],
    inspected: [],
  };
  assert.throws(() => db.saveReview({ ...request, reviewer: "" }), /复核人|reviewer/i);
  const open = db.saveReview(request);
  db.receive(files.slice(2));
  const current = compare(rows(db.state), taskId);
  const { a: left, b: right } = current.walls[0];
  const reference = structuredClone(current.ring!);
  reference.pairs[0].bottom.v += 0.001;
  reference.pairs[0].bottom.source = "manual";
  const saved = db.saveReview({
    ...request,
    basis: "algorithm",
    reason: "以原图复核角点",
    reference,
    inspected: [[left, right]],
  });
  const chosen = current.inputs[0];
  const result = fit(reference, { method: "straighten" });
  assert.ok(result.ok);
  const draft = recordPreview(
    { ring: reference, past: [], future: [], sequence: 0, previews: [] },
    { method: "straighten" },
    result,
    ENGINE_VERSION,
    true,
  );
  const applied = accept(draft, draft.previews[0].id, true);
  const assisted = db.saveReview({
    ...request,
    basis: "algorithm",
    reference: applied.ring,
    previews: applied.previews,
    finalize: true,
  });
  const final = db.saveReview({
    ...request,
    basis: chosen.recordId,
    reference: chosen.ring,
    finalize: true,
    reason: "原答完整",
  });
  const collision = readJson(files[0]) as { items: { revisions: { note: string }[] }[] };
  collision.items[0].revisions[0].note = "同号异稿";
  const other = join(dir, "another.panoresult");
  writeFileSync(other, JSON.stringify(collision));
  db.receive([other]);
  const replacement = db.state.received.at(-1)!;
  db.resolve(replacement.revision.assignmentId, replacement.recordId, "核实后改选");
  db.close();
  const reopened = ProjectFile.open(project);
  try {
    const dest = join(dir, "review.json");
    const expertPath = join(dir, "expert.json");
    reopened.export(expertPath, "final", assisted);
    const expert = JSON.parse(readFileSync(expertPath, "utf-8"));
    assert.deepEqual(expert.source.expertPreviews, JSON.parse(JSON.stringify(applied.previews)));
    const bad = structuredClone(reopened.state);
    bad.reviews!.find((r) => r.id === assisted)!.expert.previews![0].output.pairs[0].top.v += 0.01;
    assert.throws(() => checkDecisions(bad), /output/);
    reopened.export(dest, "reviews");
    const data = JSON.parse(readFileSync(dest, "utf-8"));
    const [first, second] = data.reviews;
    assert.equal(first.id, open);
    assert.equal(first.algorithm.N, 2);
    assert.equal(first.expert.state, "open");
    assert.equal(first.algorithm.ring, undefined);
    assert.equal(second.id, saved);
    assert.equal(second.algorithm.N, 3);
    assert.equal(second.expert.state, "reference");
    const output = join(dir, "expert.json");
    assert.throws(() => reopened.export(output, "final", saved), /定稿/);
    reopened.export(output, "final", final);
    const exported = JSON.parse(readFileSync(output, "utf8"));
    assert.equal(exported.reviewId, final);
    assert.equal(exported.source.recordId, chosen.recordId);
    assert.equal(exported.source.edited, false);
    assert.equal(exported.annotationMethod, "tools");
    assert.equal(exported.inputsChanged, true);
    assert.deepEqual(exported.ring, chosen.ring);
    const previousWording = structuredClone(reopened.state);
    previousWording.reviews![0].algorithm.issues[0].zh = "首答不足三位。";
    checkDecisions(previousWording);
    const unreadable = structuredClone(reopened.state);
    Object.assign(unreadable.reviews![0].algorithm.excluded[0], { reason: null });
    assert.throws(() => checkDecisions(unreadable), /review|复核/);
    const corrupted = structuredClone(reopened.state);
    corrupted.reviews![1].algorithm.filter.assignmentIds = [];
    assert.throws(() => checkDecisions(corrupted), /review|复核/);
    const lost = structuredClone(reopened.state);
    lost.reviews![0].algorithm.excluded = [];
    assert.throws(() => checkDecisions(lost), /review|复核/);
    assert.deepEqual(second.expert.reference, reference);
    assert.deepEqual(second.algorithm.ring, current.ring);
    assert.notEqual(second.algorithm.inputs[0].recordId, replacement.recordId);
    const then = rows(atReview(reopened.state, second.frame))[0];
    assert.equal(then.receipts.length, 1);
    assert.equal(then.selected?.recordId, second.algorithm.inputs[0].recordId);
    const link = second.inspected[0];
    assert.deepEqual(link.direct, ["W-01", "W-02", "W-03"]);
    for (const input of second.algorithm.inputs) {
      const memberIndex = (id: string) =>
        second.algorithm.groups
          .find((g: { id: string }) => g.id === id)
          .members.find((m: { recordId: string }) => m.recordId === input.recordId).index;
      assert.equal(Math.abs(memberIndex(link.a) - memberIndex(link.b)) % 2, 1);
    }
  } finally {
    reopened.close();
  }
  handleProject({ action: "open", paths: [project] });
  try {
    const latest = handleProject({ action: "compare", data: { taskId, filter: {} } }) as ReturnType<
      typeof compare
    >;
    assert.equal(latest.inputs[0].recordId, replacement.recordId);
    assert.equal(latest.N, 3);
  } finally {
    handleProject({ action: "close" });
  }
});
