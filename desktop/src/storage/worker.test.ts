import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { PNG } from "pngjs";
import type { Manifest } from "../contracts.ts";
import { recordPreview } from "../core/history.ts";
import { saveDraft, consent, finish, current, revise } from "../core/work.ts";
import { addPair, closeRing } from "../editor/editing.ts";
import { ENGINE_VERSION, fit, updateBaselines } from "../geometry/index.ts";
import { inspectImage, readJson, writePackage } from "../media/index.ts";
import { validateResult } from "../validation/index.ts";
import { WorkFile } from "./worker.ts";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(process.cwd(), "pano-worker-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const home = join(dir, "writable");
  const id = crypto.randomUUID();
  const png = new PNG({ width: 12, height: 6 });
  png.data.fill(145);
  const image = inspectImage(PNG.sync.write(png)).bytes;
  const name = "media/" + id + ".png";
  const manifest: Manifest = {
    format: "panotask",
    version: 1,
    projectId: crypto.randomUUID(),
    packageId: crypto.randomUUID(),
    batchId: crypto.randomUUID(),
    participantId: "W-01",
    notice: { version: "v1", text: "用途与回传说明" },
    requires: ["single-room"],
    tasks: [
      {
        id: crypto.randomUUID(),
        taskId: crypto.randomUUID(),
        purpose: "trial",
        target: "厨房",
        instruction: "",
        media: { id, file: name, mime: "image/png", width: 12, height: 6, bytes: image.length },
        assist: false,
      },
    ],
  };
  const file = join(dir, "个人.panotask");
  const pack = (m: Manifest, bytes = image) => writePackage(file, m, new Map([[name, bytes]]));
  pack(manifest);
  return { dir, home, name, file, manifest, image, pack, png };
}

test("EX4 WR1 改名恢复，点对与撤销状态落盘，拒绝同号异人、同号异图", (t) => {
  const { dir, home, file, manifest, pack, png } = fixture(t);
  manifest.packageId = "trial-copy-" + manifest.packageId;
  pack(manifest);
  const other = join(dir, "renamed.panotask");
  copyFileSync(file, other);
  const db = WorkFile.import(home, file);
  const work = consent(db.state);
  const d = current(work).draft!;
  const one = {
    ...d.drawing.ring,
    pairs: [
      {
        id: "P",
        top: {
          id: "top",
          original: { u: 0.999, v: 0.3 },
          u: 0.999,
          v: 0.3,
          source: "click" as const,
        },
        bottom: {
          id: "bottom",
          original: { u: 0.01, v: 0.7 },
          u: 0.01,
          v: 0.7,
          source: "click" as const,
        },
        gapAfter: true,
      },
    ],
  };
  const edited = saveDraft(work, work.selected, {
    ...d,
    drawing: { ...d.drawing, ring: one, sequence: 1, past: [{ ring: d.drawing.ring }] },
  });
  db.commit(edited);
  db.close();
  const restored = WorkFile.import(home, other);
  assert.deepEqual(restored.state, edited);
  restored.close();
  const [entry] = WorkFile.list(home);
  assert.equal(entry.recovery, false);
  assert.equal(entry.packageId, manifest.packageId);
  pack({ ...manifest, participantId: "other" });
  assert.throws(() => WorkFile.import(home, file), /冲突|conflict/i);
  png.data.fill(199);
  const replacement = inspectImage(PNG.sync.write(png)).bytes;
  pack(
    {
      ...manifest,
      tasks: manifest.tasks.map((j) => ({
        ...j,
        media: { ...j.media, bytes: replacement.length },
      })),
    },
    replacement,
  );
  assert.throws(() => WorkFile.import(home, file), /冲突|conflict/i);
  const original = WorkFile.import(home, other);
  assert.deepEqual(original.state, edited);
  original.close();
  assert.equal(readdirSync(home).filter((f) => f.endsWith(".panowork")).length, 1);
});

test("EX4 WR1 MA4 同号冲突与恢复副本不应中断原稿预览，重开原包才中断", (t) => {
  const { home, file, dir, manifest, pack, png } = fixture(t);
  manifest.requires.push("manhattan");
  manifest.tasks[0].assist = true;
  pack(manifest);
  const db = WorkFile.import(home, file);
  const backup = join(dir, "copy.panobackup");
  try {
    const work = consent(db.state);
    const draft = current(work).draft!;
    const empty = draft.drawing.ring;
    const ring = closeRing(
      [0.123, 0.381, 0.623, 0.87].reduce(
        (r, u) => addPair(r, { u, v: 0.26 }, { u: u + 0.002, v: 0.76 }),
        empty,
      ),
    );
    const drawn = { ...draft.drawing, ring: updateBaselines(empty, ring), sequence: 5 };
    const result = fit(drawn.ring, {});
    assert.ok(result.ok);
    const drawing = recordPreview(drawn, {}, result, ENGINE_VERSION, true);
    db.commit(saveDraft(work, work.selected, { ...draft, drawing }));
    db.backup(backup);
  } finally {
    db.close();
  }
  const before = readFileSync(db.path);
  pack({ ...manifest, participantId: "other" });
  assert.throws(() => WorkFile.import(home, file).close(), /conflict/i);
  assert.ok(before.equals(readFileSync(db.path)));
  png.data.fill(199);
  pack(manifest, inspectImage(PNG.sync.write(png)).bytes);
  assert.throws(() => WorkFile.import(home, file).close(), /image conflict/i);
  assert.throws(() => WorkFile.import(home, file, backup).close(), /image conflict/i);
  assert.ok(before.equals(readFileSync(db.path)));
  pack(manifest);
  const broken = join(dir, "broken.panobackup");
  writeFileSync(broken, "{}");
  assert.throws(() => WorkFile.import(home, file, broken).close(), /backup/i);
  assert.ok(before.equals(readFileSync(db.path)));
  WorkFile.import(home, file, backup).close();
  assert.ok(before.equals(readFileSync(db.path)));
  const reopened = WorkFile.import(home, file);
  try {
    assert.deepEqual(current(reopened.state).draft!.drawing.previews[0].actions, [
      "shown",
      "interrupted",
    ]);
    assert.throws(() => WorkFile.open(db.path).close(), /in use/i);
  } finally {
    reopened.close();
  }
});

test("EX4 WR1 主文件损坏时提示切换空目录，恢复后可从改名的原包继续作答", (t) => {
  const { home, file, dir, manifest, pack } = fixture(t);
  const old = WorkFile.import(home, file);
  const backup = join(dir, "换机.panobackup");
  const work = consent(old.state);
  const draft = current(work).draft!;
  const ring = {
    ...draft.drawing.ring,
    pairs: [
      {
        id: "first",
        gapAfter: true,
        top: {
          id: "top",
          u: 0.3,
          v: 0.25,
          original: { u: 0.3, v: 0.25 },
          source: "click" as const,
        },
        bottom: {
          id: "bottom",
          u: 0.31,
          v: 0.72,
          original: { u: 0.31, v: 0.72 },
          source: "click" as const,
        },
      },
    ],
  };
  const edited = saveDraft(work, work.selected, {
    ...draft,
    drawing: { ...draft.drawing, ring, sequence: 1, past: [{ ring: draft.drawing.ring }] },
  });
  try {
    old.backup(backup, edited);
  } finally {
    old.close();
  }
  writeFileSync(old.path, "damaged");
  assert.throws(
    () => WorkFile.import(home, file, backup).close(),
    /切换目录.*空目录.*Change folder.*empty folder/i,
  );
  assert.equal(readFileSync(old.path, "utf8"), "damaged");
  const fresh = join(dir, "新工作目录");
  const restored = WorkFile.import(fresh, file, backup);
  restored.close();
  const renamed = join(dir, "换名后.panotask");
  copyFileSync(file, renamed);
  const reopened = WorkFile.import(fresh, renamed);
  try {
    assert.equal(reopened.path, restored.path);
    assert.deepEqual(reopened.state, edited);
  } finally {
    reopened.close();
  }
  assert.equal(WorkFile.list(fresh).length, 1);
  pack({ ...manifest, participantId: "W-02" });
  assert.throws(() => WorkFile.import(fresh, file), /冲突|conflict/i);
});

test("EX4 未支持能力、媒体不符或缺图一律在写入前拒绝", (t) => {
  const { home, file, manifest, pack } = fixture(t);
  pack({ ...manifest, requires: ["two-rooms"] });
  assert.throws(() => WorkFile.import(home, file), /不兼容|[Uu]nsupported/);
  pack({
    ...manifest,
    tasks: manifest.tasks.map((j) => ({ ...j, media: { ...j.media, width: 14, height: 7 } })),
  });
  assert.throws(() => WorkFile.import(home, file), /素材|image|media/i);
  assert.equal(WorkFile.list(home).length, 0);
});

test("EX4 WR1 损坏副本缺少当前项草稿时不能占用新电脑的主工作文件", (t) => {
  const { home, file, dir } = fixture(t);
  const source = WorkFile.import(home, file);
  const backup = join(dir, "迁移.panobackup");
  try {
    source.backup(backup, consent(source.state));
  } finally {
    source.close();
  }
  const damaged = readJson(backup) as { work: ReturnType<typeof consent> };
  current(damaged.work).draft = null;
  writeFileSync(backup, JSON.stringify(damaged));
  const fresh = join(dir, "新工作目录");
  assert.throws(() => WorkFile.import(fresh, file, backup).close(), /draft|草稿/i);
  assert.equal(WorkFile.list(fresh).length, 0);
  const original = WorkFile.import(fresh, file);
  try {
    assert.equal(original.state.consent, null);
    assert.ok(current(consent(original.state)).draft);
  } finally {
    original.close();
  }
});

test("WR1–4 恢复副本要核对原包，保留两份，结果只有定稿没有草稿", (t) => {
  const { home, file, dir, manifest, pack } = fixture(t);
  const db = WorkFile.import(home, file);
  const dest = join(dir, "answer.panoresult");
  const backup = join(dir, "work.panobackup");
  const w = consent(db.state);
  db.commit(w);
  assert.throws(() => db.export(dest));
  const partial = saveDraft(w, w.selected, {
    ...current(w).draft!,
    outcome: "partial",
    note: "遮挡",
  });
  db.backup(backup, partial);
  db.commit(revise(finish(partial)));
  db.export(dest);
  const result = validateResult(readJson(dest), manifest);
  assert.equal(result.items[0].revisions[0].note, "遮挡");
  assert.equal(result.items[0].state, "revising");
  assert.equal(result.items[0].revisions.length, 1);
  const original = db.path;
  db.close();
  const recovered = WorkFile.import(home, file, backup);
  assert.deepEqual(recovered.state, partial);
  assert.notEqual(recovered.path, original);
  recovered.close();
  assert.equal(WorkFile.list(home).length, 2);
  pack({ ...manifest, packageId: "different" });
  assert.throws(() => WorkFile.import(home, file, backup));
  writeFileSync(backup, JSON.stringify({ format: "panobackup", version: 1, work: {} }));
  assert.throws(() => WorkFile.import(home, file, backup));
  const saved = WorkFile.open(original);
  assert.ok(current(saved.state).draft!.parentId);
  assert.equal(current(saved.state).revisions.length, 1);
  saved.close();
});
