import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { scenes } from "../scripts/scenes.mjs";
import { checkRoom } from "./oracle.mjs";
import { reviewSession } from "./review-session.mjs";
import { button as b, clean, importResults, visiblePhoto } from "./windows.mjs";

// Three scripted click sequences on a real panorama, not human research submissions.
// One outline preserves the short return, two simplify it. Nothing is pre-filled.
test(
  "全流程 · 管理端建项发包 → 三人画图交回 → 短墙争议 → 专家定稿导出",
  { timeout: 320000 },
  async (t) => {
    const scene = scenes.oblique;
    const { root, owner, page, path, results } = await reviewSession(t, scene, (i) =>
      scene.points.filter((_, k) => !i || k !== 7).map(([x, y, z]) => [x + i - 1, y, z]),
    );
    await importResults(owner, results[1], results[0]);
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
    await importResults(owner, results[2]);
    await b(page, "多人复核").click();
    await page.getByText("算法候选", { exact: true }).waitFor();
    await page.locator(".toast").waitFor({ state: "hidden" });
    const geometry = page.getByRole("region", { name: "共识几何" });
    assert.equal(await geometry.count(), 1);
    const endpoint = (slot) => page.getByLabel("端点 " + slot, { exact: true });
    const label = async (slot) =>
      (await endpoint(slot).locator("option:checked").textContent()).split(" ")[0];
    const worst = geometry.getByRole("button", { name: /最大墙偏角/ });
    await worst.click();
    assert.deepEqual((await worst.innerText()).match(/C\d+/g), [
      await label("A"),
      await label("B"),
    ]);
    for (const title of ["最低角", "最高角"]) {
      const extreme = geometry.getByTitle(title);
      await extreme.click();
      assert.equal((await extreme.innerText()).slice(1), await label("A"));
    }
    const offset = geometry.getByRole("button", { name: /最大点差/ });
    const initial = b(page, "初始点位");
    await initial.click();
    assert.equal(await initial.getAttribute("aria-pressed"), "true");
    await offset.click();
    assert.equal(await initial.getAttribute("aria-pressed"), "false");
    const member = (await geometry.innerText()).match(/TEST-\d+/)[0];
    assert.equal(
      await page.locator(`.em-observation[data-active="true"][data-member="${member}"]`).count(),
      2,
    );
    assert.equal((await offset.innerText()).match(/C\d+/)[0], await label("A"));
    assert.equal(await endpoint("B").inputValue(), "");
    const versions = page.getByLabel("复核版本");
    await versions.selectOption({ index: 1 });
    await page.getByText(/变更 1 人 · N 2 → 3/).waitFor();
    assert.equal(await geometry.count(), 0);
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
    assert.equal(await geometry.count(), 0);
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
    const restore = page.getByLabel("恢复落选角（可选）");
    await restore.selectOption("0");
    await page.getByText("粉色 · 待保存 " + scene.points.length + " 角").waitFor();
    await b(page, "编辑参考副本").click();
    await visiblePhoto(page);
    await b(page, "选择第 1 个角").click();
    await b(page, "上点").click();
    const y = page.getByLabel("原图 Y", { exact: true });
    await y.fill(String(Number(await y.inputValue()) + 1));
    await y.press("Enter");
    await b(page, "使用此轮廓").click();
    await b(page, "放弃副本修改，恢复来源").click();
    assert.equal(await restore.inputValue(), "");
    await page.getByText("粉色 · 待保存 " + d.algorithm.ring.pairs.length + " 角").waitFor();
    await restore.selectOption("0");
    const restoredAfter = (await restore.locator("option:checked").textContent()).match(
      /插在第 (\d+) 角后/,
    );
    await b(page, "编辑参考副本").click();
    await b(page, "选择第 " + (Number(restoredAfter[1]) + 1) + " 个角").click();
    await b(page, "删除转角").click();
    await b(page, "使用此轮廓").click();
    assert.equal(await restore.inputValue(), "");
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
    assert.equal(final.annotationMethod, "tools");
    assert.equal(final.inputCount, 3);
    assert.equal(final.source.participantId, "TEST-01");
    assert.equal(final.ring.pairs.length, scene.points.length);
    assert.deepEqual(final.ring, d.expert.reference);
    assert.equal(final.inputsChanged, false);
    await owner.exercise(path, "short-wall");
  },
);

// Known disagreement on a real photo. The three extra bends do not match each
// other, so the four shared corners survive without a direct vote for one wall.
test(
  "Stage 13–14 · 无人直连优先 → 专家副本规整与调高 → 重开并导出",
  { timeout: 240000 },
  async (t) => {
    const scene = scenes.room;
    const { root, owner, page, path, results } = await reviewSession(
      t,
      scene,
      (i) => {
        const points = scene.points.slice();
        const mid = (index, fraction) =>
          Math.round(points[index][0] + fraction * (points[index + 1][0] - points[index][0]));
        points.splice(3, 0, [mid(2, [0.22, 0.5, 0.78][i]), 155, 345]);
        if (i === 0) points.splice(1, 0, [mid(0, 0.5), 155, 345]);
        return points;
      },
      { manual: true },
    );
    const click = (name) => b(page, name).click();
    await importResults(owner, ...results);
    await click("质量复核");
    const signal = page.getByLabel("复核线索");
    for (const mode of ["weak", "unlinked"]) {
      await signal.selectOption(mode);
      assert.equal(await page.locator("button.qr-task").count(), 1);
    }
    await page.getByRole("button", { name: /查看争议墙段/ }).click();
    const walls = page.getByLabel("定位争议墙段");
    await walls.waitFor();
    assert.match(await walls.locator("option:checked").innerText(), /无人直连/);
    const votes = (kind) => page.locator('.ev-votes [data-kind="' + kind + '"]');
    assert.equal(await votes("intervening").count(), 3);
    await walls.selectOption("1");
    assert.equal(await votes("direct").count(), 2);
    await walls.selectOption("0");
    await click("采纳共识");
    await page.getByLabel("恢复落选角（可选）").selectOption("0");
    await page.getByRole("button", { name: /对照落选角原稿/ }).click();
    await page.getByText(/蓝色 · 首稿/).waitFor();
    await click("取消");

    await click("编辑共识");
    await visiblePhoto(page);
    await click("三维");
    await click("整圈拉直预览");
    await click("修正后");
    assert.ok(await b(page, "使用此轮廓").isDisabled());
    await click("采用建议");
    await click("统一层高");
    await click("采用层高");
    await click("使用此轮廓");
    const gaps = await page.locator(".ev-final .tip").innerText();
    assert.match(gaps, /距原共识最大位移.*px/);
    assert.match(gaps, /距首稿最大点差.*TEST-/);
    await page.getByLabel("复核人代号").fill("R-TEST");
    await page.getByLabel("复核依据").fill("在独立副本核对平面及顶面");
    await click("保存为专家定稿");
    await b(page, "导出本版定稿").waitFor();
    await click("返回按图对照");
    await click("关闭项目");
    await owner.pick(path);
    await click("打开项目");
    await click("多人复核");
    await page.getByLabel("复核版本").selectOption({ index: 1 });
    const output = join(root, "expert.json");
    await owner.pick(output);
    await click("导出本版定稿");
    await clean(page);
    const final = JSON.parse(readFileSync(output, "utf8"));
    assert.equal(final.annotationMethod, "manual");
    assert.equal(final.inputCount, 3);
    assert.equal(final.source.kind, "algorithm");
    const [fit, level] = final.source.expertPreviews;
    checkRoom(fit, level, final.ring);
    assert.equal(level.options.level.from, fit.id);
    assert.deepEqual(level.input, fit.output);
    assert.deepEqual(level.output, final.ring);
    assert.deepEqual(
      final.ring.pairs.map((p) => p.bottom),
      fit.output.pairs.map((p) => p.bottom),
    );
    assert.deepEqual(
      final.ring.pairs.map((p) => p.id),
      fit.input.pairs.map((p) => p.id),
    );
  },
);
