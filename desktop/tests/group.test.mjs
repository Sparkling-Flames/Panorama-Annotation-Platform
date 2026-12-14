import assert from "node:assert/strict";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scenes } from "../scripts/scenes.mjs";
import { ProjectFile } from "../src/storage/project.ts";
import {
  button as b,
  startApp,
  beginTask,
  cleanup,
  drawPairs,
  exportResult,
  visiblePhoto,
} from "./windows.mjs";

const clean = (page) => page.locator(".veil.busy").waitFor({ state: "hidden", timeout: 90000 });

// Three scripted click sequences on a real panorama, not human research submissions.
// One outline preserves the short return, two simplify it. Nothing is pre-filled.
test(
  "RV2–5 三个测试代号 · 查回短墙、调整对应、另存专家参考与导出",
  { timeout: 320000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), "PanoReview-"));
    let worker, owner;
    t.after(() => cleanup(root, worker, owner));
    const path = join(root, "回件演练.panoproj");
    const p = ProjectFile.create(path, "脚本演练 · 三个测试代号");
    const scene = scenes.oblique;
    let packs;
    try {
      const ids = p.addImages([scene.image]).added.map((a) => a.id);
      packs = p.issue(
        {
          purpose: "trial",
          target: "壁炉所在房间",
          assist: true,
          notice: "仅供界面验证",
          instruction: "留意壁炉边的短墙。",
          allocations: ["TEST-01", "TEST-02", "TEST-03"].map((participantId) => ({
            participantId,
            assetIds: ids,
          })),
        },
        root,
      );
    } finally {
      p.close();
    }
    const results = [];
    for (const [i, pack] of packs.entries()) {
      worker = await startApp("PanoLabel", join(root, "test" + i), 1440, 900);
      await beginTask(worker, pack);
      const w = worker.page;
      const points = scene.points
        .filter((_, k) => !i || k !== 7)
        .map(([x, y, z]) => [x + i - 1, y, z]);
      await drawPairs(w, points);
      await b(w, "闭合轮廓").click();
      await b(w, "检查并定稿").click();
      await b(w, "确认定稿").click();
      await w.getByText("已定稿", { exact: true }).first().waitFor();
      const file = join(root, "test" + i + ".panoresult");
      await exportResult(worker, file);
      results.push(file);
      await worker.close();
    }
    owner = await startApp("PanoProject", root, 1536, 900);
    const page = owner.page;
    await owner.pick(path);
    await b(page, "打开项目").click();
    await clean(page);
    await owner.pick(results[1], results[0]);
    await b(page, "导入结果").click();
    await clean(page);
    await page.getByRole("button", { name: /^全景素材/ }).click();
    await page.getByRole("button", { name: /^按图对照 / }).click();
    await b(page, "查看标注 TEST-01").click();
    await b(page, "放大全景").click();
    await b(page.getByRole("dialog"), "多人复核").click();
    await page.getByText("仅对照个人答卷", { exact: true }).waitFor();
    await b(page, "复核条件").click();
    await page.getByLabel("改判 TEST-01 · 壁炉所在房间").selectOption({ label: "壁炉所在房间" });
    await b(page, "按条件比较").click();
    await b(page, "记录裁决").click();
    await page.getByLabel("复核人代号").fill("R-TEST");
    await page.getByLabel("复核依据").fill("脚本演练，第三份未到，暂留未决。");
    await b(page, "保存复核版本").click();
    await clean(page);
    await b(page, "返回按图对照").click({ timeout: 4000 });
    await page.getByText("125%", { exact: true }).waitFor();
    assert.equal(await b(page, "查看标注 TEST-01").getAttribute("aria-pressed"), "true");
    await page.getByText("专家分类 · 壁炉所在房间", { exact: true }).waitFor({ timeout: 4000 });
    await b(page.getByRole("dialog"), "关闭").click();
    await b(page, "多人复核").click();
    await page.getByText("仅对照个人答卷", { exact: true }).waitFor();
    await b(page, "返回项目").click();
    await owner.pick(results[2]);
    await b(page, "导入结果").click();
    await clean(page);
    await b(page, "多人复核").click();
    await page.getByText("算法候选", { exact: true }).waitFor();
    await page.locator(".toast").waitFor({ state: "hidden" });
    const versions = page.getByLabel("复核版本");
    await versions.selectOption({ index: 1 });
    await page.getByText(/变更 1 人 · N 2 → 3/).waitFor();
    await b(page, "版本依据").click();
    await page.getByText(/新增回件 1/).waitFor();
    await b(page.getByRole("dialog"), "关闭").click();
    await b(page, "沿用条件新建比较").click();
    await page.getByText("算法候选", { exact: true }).waitFor();
    const rejected = b(page, "显示落选角");
    if ((await rejected.getAttribute("aria-pressed")) !== "true") await rejected.click();
    await page.getByText("另有转角", { exact: true }).waitFor();
    assert.equal(await page.locator('.ev-votes [data-kind="direct"]').count(), 2);
    await page.locator(".ev-counts button").last().click();
    assert.equal(await page.locator(".ev-votes button").count(), 2);
    await page.locator(".ev-counts button").last().click();
    assert.equal(await page.locator(".ev-votes button").count(), 3);
    await b(page, "标记此段").click();
    await owner.capture("consensus");
    await b(page, "查看首答 TEST-01").click();
    await visiblePhoto(page);
    await b(page, "返回多人复核").click();
    await page.locator(".ev-corners .minority").first().click();
    await page
      .locator(".ev-member")
      .getByText(/TEST-01/)
      .first()
      .click();
    await owner.capture("minority");
    await b(page, "返回汇总").click();
    await page.locator(".ev-corners button:not(.minority)").first().click();
    await page.getByLabel("调整对应 TEST-01").selectOption("split");
    await page.getByText("调整后候选", { exact: true }).waitFor();
    await b(page, "撤销调整").click();
    await b(page, "已标记").waitFor({ timeout: 2500 });
    await b(page, "记录裁决").click();
    await page.getByLabel("复核人代号").fill("R-TEST");
    await page.getByLabel("复核依据").fill("操作演练，保留第一份答卷的短墙。");
    await page.getByLabel("参考轮廓").selectOption({ label: "个人首稿 · TEST-01" });
    await b(page, "编辑参考副本").click();
    await visiblePhoto(page);
    let warned = await owner.app.evaluate(({ BrowserWindow, dialog }) => {
      let prompt = false;
      const original = dialog.showMessageBoxSync;
      dialog.showMessageBoxSync = () => {
        prompt = true;
        return 0;
      };
      BrowserWindow.getAllWindows()[0].close();
      dialog.showMessageBoxSync = original;
      return prompt;
    });
    assert.ok(warned, "关闭前应提示保存复核修改");
    await b(page, "使用此轮廓").click();
    await b(page, "保存复核版本").click();
    await clean(page);
    await b(page, "查看专家参考").click();
    await visiblePhoto(page);
    await b(page, "返回复核").click();
    const out = join(root, "review.json");
    await owner.pick(out);
    await b(page, "导出复核").click();
    await clean(page);
    const [first, d] = JSON.parse(readFileSync(out, "utf8")).reviews;
    assert.equal(first.algorithm.N, 2);
    assert.equal(first.expert.state, "open");
    assert.equal(d.algorithm.N, 3);
    assert.equal(d.algorithm.ring.pairs.length, scene.points.length - 1);
    assert.equal(d.expert.reference.pairs.length, scene.points.length);
    const [edge] = d.inspected;
    assert.equal(edge.both.length, 3);
    assert.deepEqual(edge.direct, ["TEST-02", "TEST-03"]);
    assert.equal(edge.people[0].kind, "intervening");
    await b(page, "沿用条件新建比较").click();
    await b(page, "编辑共识").click();
    await visiblePhoto(page);
    await b(page, "使用此轮廓").click();
    await page.getByLabel("恢复落选角（可选）").selectOption("0");
    await page.getByText("粉色 · 待保存 " + scene.points.length + " 角").waitFor();
    await b(page, "取消").click();
    await page.getByLabel("首稿分组").selectOption("count");
    assert.equal(await page.locator(".ev-pattern").count(), 2);
    await page.locator(".ev-show").filter({ hasText: "TEST-01" }).click();
    await b(page, "采纳个人稿").click();
    await page.getByText(/原首稿含落选角组 1/).waitFor();
    await page.getByLabel("复核人代号").fill("R-TEST");
    await page.getByLabel("复核依据").fill("保留个人稿的短墙");
    await b(page, "保存为专家定稿").click();
    const finalPath = join(root, "final.json");
    await owner.pick(finalPath);
    await b(page, "导出本版定稿").click();
    await clean(page);
    const final = JSON.parse(readFileSync(finalPath, "utf8"));
    assert.equal(final.source.participantId, "TEST-01");
    assert.equal(final.ring.pairs.length, scene.points.length);
    assert.equal(final.inputsChanged, false);
    await owner.exercise(path, "short-wall");
  },
);
