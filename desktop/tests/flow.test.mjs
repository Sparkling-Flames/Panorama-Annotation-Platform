import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { scenes } from "../scripts/scenes.mjs";
import { checkRoom } from "./oracle.mjs";
import { readImage } from "../src/media/images.ts";
import { PNG } from "pngjs";
import {
  button as b,
  startApp,
  clean,
  beginAllocation,
  issueTasks,
  importResults,
  visiblePhoto,
  drawPairs,
  imageClicks,
  beginTask,
  cleanup,
  exportResult,
} from "./windows.mjs";

const show = (page, text) => page.getByText(text, { exact: true }).first().waitFor();

// Only compare pixels on room surfaces. The toolbar also changes with mode.
async function checkTexture(page) {
  const canvas = page.locator(".pe-model canvas");
  const frame = async () => PNG.sync.read(await canvas.screenshot());
  await b(page, "白模").waitFor();
  const solid = await frame();
  await b(page, "线框").click();
  const wire = await frame();
  const { width, height } = solid;
  const different = (a, b, k) =>
    Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) > 42;
  const surface = [];
  for (let y = 60; y < height - 30; y += 2)
    for (let x = 10; x < width - 10; x += 2) {
      const k = 4 * (y * width + x);
      if (different(solid.data, wire.data, k)) surface.push(k);
    }
  assert.ok(surface.length > (width * height) / 400, "白模和线框没有可辨别的房间表面");
  await b(page, "纹理").click();
  const deadline = Date.now() + 12000;
  do {
    const texture = await frame();
    assert.deepEqual([texture.width, texture.height], [width, height]);
    const changed = surface.filter(
      (k) => different(solid.data, texture.data, k) && different(wire.data, texture.data, k),
    );
    const shades = new Set(
      changed.map(
        (k) =>
          (texture.data[k] >> 4) * 256 +
          (texture.data[k + 1] >> 4) * 16 +
          (texture.data[k + 2] >> 4),
      ),
    );
    if (changed.length > surface.length * 0.15 && shades.size >= 16) return;
  } while (Date.now() < deadline);
  assert.fail("纹理模式未在墙面或地面产生可见变化");
}
test(
  "EX1–5/ED/WR/MA/RV1 Windows 两份独立程序实图制包、作答、核对与返工",
  { timeout: 300000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), "PanoFlow-"));
    const { image: sample, points: corners } = scenes.room;
    const project = join(root, "测试项目.panoproj");
    const returned = join(root, "answer.panoresult");
    const research = join(root, "export.json");
    let owner, annotator;
    t.after(() => cleanup(root, owner, annotator));
    owner = await startApp("PanoProject", root, 1920, 1080);
    const p = owner.page;
    await owner.pick(project);
    await b(p, "新建项目").click();
    const modal = p.getByRole("dialog");
    await modal.waitFor();
    const title = modal.getByLabel("项目名称");
    assert.ok(
      await title.evaluate((el) => el === document.activeElement),
      "项目名称应获得初始焦点",
    );
    for (let i = 0; i < 3; i++) {
      await p.keyboard.press("Tab");
      assert.ok(
        await modal.evaluate(
          (el) => document.activeElement === document.body || el.contains(document.activeElement),
        ),
        "Tab 不应穿透新建项目对话框",
      );
    }
    await title.fill("试标 · 客厅");
    await b(modal, "创建并保存").click();
    await clean(p);
    const codes = ["A01"];
    await beginAllocation(owner, [sample], codes);
    const [task] = await issueTasks(owner, root, codes);
    annotator = await startApp("PanoLabel", root);
    const w = annotator.page;
    await beginTask(annotator, task);
    const { position } = await imageClicks(w);
    const [x0, top0, bottom0] = corners[0];
    await w.mouse.move(...position(x0 / 1024, top0 / 512));
    await w.mouse.down();
    await w.mouse.move(...position((x0 + 9) / 1024, bottom0 / 512), { steps: 5 });
    await annotator.capture("stroke");
    await w.mouse.up();
    const width = await drawPairs(w, corners.slice(1));
    await b(w, "闭合轮廓").click();
    await show(w, "本机已保存");
    await b(w, "三维").click();
    await checkTexture(w);
    assert.equal(await w.getByText(/纹理不可用|WebGL 不可用/).count(), 0);
    await annotator.capture("texture");
    await b(w, "俯视图").click();
    await b(w, "整圈拉直预览").click();
    await b(w, "采用建议").waitFor();
    await annotator.capture("fit");
    await b(w, "采用建议").click();
    await b(w, "撤销").click();
    await b(w, "重做").click();
    await b(w, "统一层高").click();
    await b(w, "定位墙顶 1").click();
    const y = w.getByLabel("墙顶 Y", { exact: true });
    const target = (Number(await y.inputValue()) + 2.53).toFixed(2);
    await y.fill(target);
    await y.press("Enter");
    await b(w, "局部放大").click();
    await w.locator('svg.pe-loupe[aria-disabled="false"]').click();
    assert.equal(Number(await y.inputValue()), Number(target));
    await b(w, "采用层高").click();
    await b(w, "撤销").click();
    await b(w, "统一层高").waitFor();
    await b(w, "重做").click();
    await b(w, "检查并定稿").click();
    await w.getByRole("dialog").locator("textarea").fill("实景操作验收，点位仅作演示。");
    await b(w.getByRole("dialog"), "确认定稿").click();
    await show(w, "已定稿");
    const answer = await exportResult(annotator, returned);
    const revision = answer.items[0].revisions[0];
    assert.equal(revision.ring.pairs.length, corners.length);
    for (const [i, [x, top, bottom]] of corners.entries()) {
      const pair = revision.ring.pairs[i];
      assert.equal(pair.id, revision.previews[0].input.pairs[i].id);
      assert.equal(!!pair.stroke, i === 0);
      if (i === 0) assert.equal(pair.top.original.u, pair.bottom.original.u, "拖画共享方位");
      if (i === 1) assert.notEqual(pair.top.original.u, pair.bottom.original.u, "分点保留横差");
      for (const [point, px, py] of [
        [pair.top, x, top],
        [pair.bottom, i === 0 ? x : x + 1, bottom],
      ]) {
        assert.ok(
          Math.abs(point.original.u - px / 1024) <= 1.5 / width &&
            Math.abs(point.original.v - py / 512) <= 3 / width,
          `第 ${i + 1} 角的原始点应按点击顺序保留`,
        );
      }
    }
    const [fit, level] = revision.previews;
    checkRoom(fit, level, revision.ring);
    assert.ok(
      Math.abs(revision.ring.pairs[0].top.v * readImage(sample).height - Number(target)) < 0.01,
      "导出的第一角必须落在手动指定的墙顶像素上",
    );
    assert.equal(fit.options.method, "straighten");
    assert.deepEqual(fit.actions, ["shown", "accepted", "undone", "redone"]);
    assert.deepEqual(level.actions, fit.actions);
    assert.equal(level.options.level.from, fit.id);
    assert.deepEqual(level.input, fit.output);
    assert.deepEqual(revision.ring, level.output);
    assert.deepEqual(
      revision.ring.pairs.map((p) => p.bottom),
      fit.output.pairs.map((p) => p.bottom),
    );
    assert.equal(JSON.stringify(answer).includes(sample), false);
    await importResults(owner, returned);
    await b(p, "查看答卷").first().click();
    await visiblePhoto(p);
    await b(p, "规整前").click();
    await b(p, "规整建议").click();
    await p.getByLabel("对照图层").selectOption("clicks");
    await p.locator(".toast").waitFor({ state: "hidden" });
    await owner.capture("review");
    await b(p, "答卷详情").click();
    await modal.waitFor();
    await p.keyboard.press("Escape");
    await b(p, "退回修订").click();
    await modal.locator("textarea").fill("请确认门边短墙。");
    await owner.pick(root);
    await b(modal, "生成返工包").click();
    await clean(p);
    const retry = readdirSync(root).find((n) => n.endsWith(".panotask") && join(root, n) !== task);
    assert.ok(retry, "单独生成返工包");
    await b(w, "知道了").click();
    await b(w, "任务包选项").click();
    await b(w, "关闭任务包").click();
    await beginTask(annotator, join(root, retry));
    await show(w, "请确认门边短墙。");
    await w.locator('[data-part="top"]').first().waitFor();
    await b(w, "检查并定稿").click();
    await b(w, "确认定稿").click();
    await show(w, "已定稿");
    const second = join(root, "feedback.panoresult");
    const reworked = (await exportResult(annotator, second)).items[0];
    assert.ok(reworked.feedbackOpenedAt);
    assert.equal(reworked.revisions[0].sourceRevisionId, revision.id);
    assert.deepEqual(reworked.revisions[0].ring, revision.ring);
    await importResults(owner, returned, second);
    await p.getByLabel("筛选人员").selectOption("A01");
    await b(p, "查看答卷").last().click();
    await p.getByLabel("对照图层").selectOption("source");
    await b(p, "返回项目").first().click();
    assert.equal(await p.getByLabel("筛选人员").inputValue(), "A01", "返回项目应保留人员筛选");
    await b(p, "导出数据").click();
    await owner.pick(research);
    await b(p, "导出个人答卷").click();
    await clean(p);
    const report = JSON.parse(readFileSync(research, "utf8"));
    assert.equal(report.assignments.length, 2);
    assert.equal(report.assignments[0].versions.length, 1);
    assert.deepEqual(report.assignments[0].versions[0].revision, revision);
    assert.deepEqual(report.assignments[1].versions[0].revision, reworked.revisions[0]);
    const backup = join(root, "backup.panoproj");
    await owner.pick(backup);
    await b(p, "备份项目").click();
    await clean(p);
    await b(p, "关闭项目").click();
    await owner.pick(backup);
    await b(p, "打开项目").click();
    await clean(p);
    await p.getByRole("button", { name: /发放与回收/ }).click();
    assert.equal(await b(p, "查看答卷").count(), 2);
  },
);
