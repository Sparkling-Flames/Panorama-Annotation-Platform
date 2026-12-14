import test from "node:test";
import assert from "node:assert/strict";
import { basename, join } from "node:path";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { readPackage } from "../src/media/index.ts";
import {
  button as b,
  startApp,
  drawPairs,
  visiblePhoto,
  beginTask,
  cleanup,
  exportResult,
} from "./windows.mjs";

const clean = (page) => page.locator(".veil.busy").waitFor({ state: "hidden", timeout: 90000 });
const scenes = JSON.parse(
  readFileSync(process.env.PANO_SPACES || "samples/spaces.local.json", "utf8").replace(
    /^\uFEFF/,
    "",
  ),
);

async function assign(owner, root, scene, mode, codes) {
  const page = owner.page;
  const modal = page.getByRole("dialog");
  await owner.pick(scene.image);
  await b(page, "导入全景").first().click();
  await clean(page);
  await page.getByText(basename(scene.image), { exact: true }).first().waitFor();
  await b(page, "分配任务").click();
  await modal.getByLabel("参与者代号").fill(codes);
  await b(modal, mode).click();
  for (const [i, { label, anchor }] of scene.targets.entries()) {
    if (i > 1) await b(modal, "增加候选范围").click();
    await modal.getByLabel("空间名称 " + "ABC"[i]).fill(label);
    const image = modal.locator(".space-map");
    await image.scrollIntoViewIfNeeded();
    const rect = await image.boundingBox();
    await image.click({ position: { x: rect.width * anchor.u, y: rect.height * anchor.v } });
  }
  if (process.env.PANO_CAPTURE) await page.locator(".toast").waitFor({ state: "hidden" });
  await owner.capture(mode === "门洞分房" ? "define" : "candidates");
  await owner.pick(root);
  await b(modal, "生成个人任务包").click();
  await clean(page);
  await modal.waitFor({ state: "hidden" });
  const packs = readdirSync(root)
    .filter((n) => n.endsWith(".panotask"))
    .map((n) => join(root, n));
  const first = readPackage(packs[0]);
  assert.equal(first.images.size, 1);
  assert.deepEqual(
    first.manifest.tasks.map((j) => j.space.label),
    scene.targets.map((s) => s.label),
  );
  return packs;
}

async function projectFor(root) {
  const owner = await startApp("PanoProject", root, 1440, 900);
  await owner.pick(join(root, "实景演练.panoproj"));
  await b(owner.page, "新建项目").click();
  await owner.page.getByLabel("项目名称").fill("房间范围复核 · 脚本演练");
  await b(owner.page, "创建并保存").click();
  await clean(owner.page);
  return owner;
}

async function outline(page, points, opening = false) {
  if (opening) {
    const top = (await (await visiblePhoto(page)).boundingBox()).y;
    await drawPairs(page, points.slice(0, 2));
    assert.equal((await page.getByTestId("panorama").boundingBox()).y, top, "画完门槛后画布跳动");
    await page.getByLabel("封口依据").selectOption("inferred");
    await b(page, "设为封口").click();
  }
  await drawPairs(page, opening ? points.slice(2) : points);
  await b(page, "闭合轮廓").click();
  await page.getByText("本机已保存", { exact: true }).first().waitFor();
}
async function finalize(worker, capture) {
  const { page } = worker;
  await b(page, "检查并定稿").click();
  const modal = page.getByRole("dialog", { name: "检查并定稿" });
  if (capture) {
    await modal.getByText("门槛封口 1–2 · 推测", { exact: true }).waitFor();
    await worker.capture(capture);
  }
  await b(modal, "确认定稿").click();
  await modal.waitFor({ state: "hidden" });
  await clean(page);
}

test("DR2–4 实景门槛先 B 后 A，两室联看、独立回件及项目复核", { timeout: 240000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "PanoDoor-"));
  let owner, worker;
  t.after(() => cleanup(root, owner, worker));
  owner = await projectFor(root);
  const scene = scenes.doorway;
  const [path] = await assign(owner, root, scene, "门洞分房", "DR-1");
  worker = await startApp("PanoLabel", root, 1366, 768);
  await beginTask(worker, path);
  const w = worker.page;
  await b(w, "B · " + scene.targets[1].label).click();
  await clean(w);
  await outline(w, scene.b, true);
  await b(w, "整圈拉直预览").click();
  const alerts = w.locator(".pe-fit-setup .pe-issues");
  await alerts.waitFor();
  assert.ok(
    await alerts.evaluate((list) => {
      const scope = list.parentElement.querySelector(".pe-scope");
      const bottom = list.lastElementChild.getBoundingClientRect().bottom;
      return (
        Math.min(bottom, list.getBoundingClientRect().bottom) <=
          scope.getBoundingClientRect().top &&
        (bottom <= scope.getBoundingClientRect().top || getComputedStyle(list).overflowY === "auto")
      );
    }),
    "结构保护提示遮住了调整范围",
  );
  await b(w, "关闭规整面板").click();
  await finalize(worker);
  const first = await exportResult(worker, join(root, "first.panoresult"));
  assert.equal(first.items[1].revisions[0].blockedFits, 1);
  assert.deepEqual(
    first.items.map((item) => item.revisions.length),
    [0, 1],
  );
  await b(w, "知道了").click();
  await b(w, "A · " + scene.targets[0].label).click();
  await clean(w);
  await outline(w, scene.a, true);
  assert.equal(await b(w, "按 B 室主轴预览").isEnabled(), true);
  await b(w, "联看两室").click();
  await b(w, "俯视图").click();
  await worker.capture("door-plan");
  await b(w, "三维").click();
  await w.waitForTimeout(900);
  await worker.capture("door-model");
  await finalize(worker, "door-final");
  const out = join(root, "both.panoresult");
  const both = await exportResult(worker, out);
  assert.deepEqual(both.items[1], first.items[1]);
  assert.equal(both.items[0].space.groupId, both.items[1].space.groupId);
  assert.equal(both.items[0].revisions[0].ring.closure.evidence, "inferred");
  assert.notDeepEqual(both.items[0].revisions[0].ring, both.items[1].revisions[0].ring);
  const p = owner.page;
  await owner.pick(out);
  await b(p, "导入结果").click();
  await clean(p);
  assert.equal(await b(p, "查看答卷").count(), 2);
  await b(p, "查看答卷").first().click();
  await visiblePhoto(p);
  await b(p, "联看两室").click();
  await p
    .locator(".pe-opening-diff")
    .getByText(/封口夹角/)
    .waitFor();
  if (process.env.PANO_CAPTURE) await p.locator(".toast").waitFor({ state: "hidden" });
  await owner.capture("door-review");
  await b(p, "返回项目").first().click();
  await b(p, "多人复核").click();
  await p.getByText("仅对照个人答卷", { exact: true }).waitFor();
  const select = p.getByLabel("复核目标");
  await select.selectOption(both.items[1].taskId);
  await b(p, "记录裁决").click();
  await p.getByLabel("复核人代号").fill("R1");
  await p.getByLabel("复核依据").fill("只有一位试标，先保留未决");
  await b(p, "保存复核版本").click();
  await clean(p);
  const output = join(root, "decision.json");
  await owner.pick(output);
  await b(p, "导出复核").click();
  await clean(p);
  const { reviews } = JSON.parse(readFileSync(output, "utf8"));
  assert.equal(reviews[0].algorithm.space.key, "B");
  assert.equal(reviews[0].algorithm.N, 1);
  assert.equal(reviews[0].expert.state, "open");
  await owner.exercise(join(root, "实景演练.panoproj"), "two-rooms");
});

test("DR1 同一实景三个候选，重叠范围逐圈作答，身份各异", { timeout: 220000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "PanoScope-"));
  let owner, worker;
  t.after(() => cleanup(root, owner, worker));
  owner = await projectFor(root);
  const s = scenes.candidate;
  const [path] = await assign(owner, root, s, "候选范围", "SC-1");
  worker = await startApp("PanoLabel", root, 1366, 768);
  await beginTask(worker, path);
  const w = worker.page;
  for (const [i, points] of [s.a, s.b, s.c].entries()) {
    if (i) {
      await b(w, "ABC"[i] + " · " + s.targets[i].label).click();
      await clean(w);
    }
    await outline(w, points);
    await finalize(worker);
  }
  const out = join(root, "choices.panoresult");
  const { items } = await exportResult(worker, out);
  assert.deepEqual(
    items.map((r) => r.space.key),
    ["A", "B", "C"],
  );
  assert.equal(new Set(items.map((r) => r.taskId)).size, 3);
  assert.deepEqual(
    items.map((r) => r.revisions[0].ring.pairs.length),
    [s.a.length, s.b.length, s.c.length],
  );
  await owner.pick(out);
  await b(owner.page, "导入结果").click();
  await clean(owner.page);
  assert.equal(await b(owner.page, "查看答卷").count(), 3);
  await b(owner.page, "多人复核").click();
  await owner.page.getByText("仅对照个人答卷", { exact: true }).waitFor();
  const otherTargets = await owner.page.locator(".ev-excluded").allTextContents();
  for (const { space } of items.slice(1)) {
    assert.ok(
      otherTargets.some((label) => label.includes(space.key + " · " + space.label)),
      "须区分未纳入的同人同批候选 " + space.key,
    );
  }
  await owner.exercise(join(root, "实景演练.panoproj"), "three-scopes");
});
