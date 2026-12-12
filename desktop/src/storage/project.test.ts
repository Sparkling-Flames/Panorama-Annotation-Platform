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
import { PNG } from "pngjs";
import jpeg from "jpeg-js";
import type { IssuePlan } from "../contracts.ts";
import { consent, current, finish, saveDraft } from "../core/work.ts";
import { accept, commit, recordPreview } from "../core/history.ts";
import { ENGINE_VERSION, fit } from "../geometry/index.ts";
import { handleProject } from "../main/projectEngine.ts";
import { readJson, readPackage } from "../media/index.ts";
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
    assert.equal(ok.added, 1);
    assert.equal(repeat.duplicates, 1);
    const prior = rows(db.state)[0].selected!;
    assert.deepEqual(prior.revision.previews[0].actions, ["shown", "accepted"]);
    const again = db.feedback({ recordId: prior.recordId, feedback: "复核短墙" }, outgoing);
    assert.equal(db.receive([submit(dir, again, "返工")])[0].added, 1);
    const clash = db.receive([submit(dir, sentAgain, "并行", true)]);
    assert.equal(clash[0].conflicts, 1);
    const task = db.state.packages[0].tasks[0];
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
    assert.ok(healthy && "project" in healthy);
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
  const { project, outgoing, a, b } = fixture(t);
  const db = ProjectFile.create(project, "图片不完整");
  const [first, second] = db.addImages([a, b]).added;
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
  } finally {
    reopened.close();
  }
});
