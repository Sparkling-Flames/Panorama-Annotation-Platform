import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { scenes } from "../scripts/scenes.mjs";
import {
  button as b,
  startApp,
  clean,
  visiblePhoto,
  beginTask,
  cleanup,
  drawPairs,
  exportResult,
} from "./windows.mjs";
import { ProjectFile } from "../src/storage/project.ts";
import { project } from "../src/geometry/index.ts";
import { checkStructure } from "./oracle.mjs";

const oblique = scenes.oblique.points;
const alcove = scenes.alcove.points;

async function draw(page, points) {
  await drawPairs(page, points);
  await b(page, "闭合轮廓").click();
  await b(page, "重新打开").waitFor();
}
const saved = (page) => page.getByText("本机已保存", { exact: true }).waitFor();
async function finalize(page, note) {
  await b(page, "检查并定稿").click();
  const modal = page.getByRole("dialog");
  await modal.locator("textarea").fill(note);
  await b(modal, "确认定稿").click();
  await page.getByText("已定稿", { exact: true }).first().waitFor();
}
test(
  "MA2–6 实景斜墙限制全圈规整、锁墙与局部拟合、短墙凹口、重开核对",
  { timeout: 330000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), "PanoShapes-"));
    const path = join(root, "shape.panoproj");
    const owner = ProjectFile.create(path, "脚本演练 · 局部规整");
    let task, active;
    t.after(() => cleanup(root, active));
    try {
      const report = owner.addImages([scenes.oblique.image, scenes.alcove.image]);
      assert.deepEqual(report.errors, []);
      [task] = owner.issue(
        {
          allocations: [{ participantId: "DEMO-FIT", assetIds: report.added.map((a) => a.id) }],
          purpose: "trial",
          assist: true,
          target: "房间主体",
          instruction: "标出房间轮廓，保留真实斜墙。",
          notice: "仅作程序验收，遮挡按推测记录。",
        },
        root,
      );
    } finally {
      owner.close();
    }
    active = await startApp("PanoLabel", root);
    let w = active.page;
    await beginTask(active, task);
    await draw(w, oblique);
    await b(w, "曼哈顿规整").click();
    await b(w, "整圈").click();
    await b(w, "查看建议").click();
    await w.locator(".pe-issues").waitFor();
    assert.equal(await b(w, "采用建议").count(), 0);
    await b(w, "关闭规整面板").click();
    await b(w, "选择第 5 个角").click();
    await b(w, "锁定墙段").click();
    if (process.env.PANO_CAPTURE) {
      const backup = join(root, "example.panobackup");
      await saved(w);
      await active.pick(backup);
      await b(w, "任务包选项").click();
      await b(w, "另存恢复副本").click();
      await w
        .getByText(/恢复副本已保存/)
        .first()
        .waitFor();
      copyFileSync(task, resolve("tmp/flows/fit.panotask"));
      copyFileSync(backup, resolve("tmp/flows/fit.panobackup"));
      await w.locator(".toast").waitFor({ state: "hidden" });
    }

    // A wrapped wall from the next panorama copy must not intercept the seam-side handle.
    await b(w, "选择第 10 个角").click();
    await b(w, "曼哈顿规整").click();
    await b(w, "小幅优先").click();
    await b(w, "查看建议").click();
    await b(w, "采用建议").waitFor();
    await active.capture("gentle");
    await b(w, "放弃建议").click();
    await b(w, "曼哈顿规整").click();
    await b(w, "只调这一角").click();
    await b(w, "采用建议").waitFor();
    const foot = w.locator('.pe-panorama .pe-drawing [data-part="bottom"] .pe-end').nth(9);
    const rect = await foot.boundingBox();
    const x = rect.x + rect.width / 2,
      y = rect.y + rect.height / 2;
    await w.mouse.move(x, y);
    await w.mouse.down();
    await w.mouse.move(x, y + 2);
    await w.locator(".pe-panorama .pe-overlay .pe-target").first().waitFor({ timeout: 4000 });
    await active.capture("snap");
    await w.mouse.up();
    await w.locator(".pe-fit-review").waitFor({ state: "hidden" });
    await w.keyboard.press("Control+z");
    await b(w, "选择第 1 个角").click();
    await b(w, "曼哈顿规整").click();
    await b(w, "局部").click();
    await w.getByLabel("截止墙", { exact: true }).selectOption({ label: "3–4" });
    await w.getByLabel("方向基准", { exact: true }).selectOption({ label: "2–3" });
    await b(w, "查看建议").click();
    await w.locator(".pe-issues").waitFor();
    assert.equal(await b(w, "采用建议").count(), 0, "手选范围也要检查端点位移");
    await w.getByLabel("起始墙", { exact: true }).selectOption({ label: "11–1" });
    await w.getByLabel("截止墙", { exact: true }).selectOption({ label: "2–3" });
    await active.capture("setup");
    await b(w, "查看建议").click();
    await b(w, "采用建议").waitFor();
    const collisions = await w
      .locator(".pe-panorama .pe-drawing")
      .first()
      .evaluate((layer) => {
        const tags = [...layer.querySelectorAll('[data-copy="0"] .pe-index rect')];
        const marks = [
          ...tags,
          ...layer.querySelectorAll('[data-copy="0"] :is(.pe-end, .pe-vertical)'),
        ];
        const blockedTags = tags.flatMap((tag, i) => {
          const a = tag.getBoundingClientRect();
          const blocked = marks.some((other) => {
            const b = other.getBoundingClientRect();
            return (
              tag !== other &&
              a.left < b.right &&
              a.right > b.left &&
              a.top < b.bottom &&
              a.bottom > b.top
            );
          });
          return blocked ? [i + 1] : [];
        });
        return { count: tags.length, blockedTags };
      });
    assert.deepEqual(
      collisions,
      { count: oblique.length, blockedTags: [] },
      "密集墙角的编号不能与其他编号或墙角线互相遮挡",
    );
    await active.capture("oblique");
    await b(w, "检查并定稿").click();
    await b(w, "返回处理建议").click();
    await b(w, "采用建议").click();
    await saved(w);
    await active.close();
    active = undefined;
    active = await startApp("PanoLabel", root, 1920, 1080);
    w = active.page;
    await w.locator(".local-record").first().click();
    await visiblePhoto(w);
    await clean(w);
    await b(w, "选择第 5 个角").click();
    await b(w, "解锁墙段").waitFor();
    await b(w, "撤销").click();
    await b(w, "重做").click();
    await finalize(w, "锁定斜墙，局部规整。仅作界面演示。");
    await b(w, "下一待办").click();
    await clean(w);
    await draw(w, alcove);
    await b(w, "曼哈顿规整").click();
    await b(w, "查看建议").click();
    await b(w, "采用建议").waitFor();
    await active.capture("alcove");
    // Skipping the last pending item must end the preview in the visible editor as well as on disk.
    await b(w, "暂跳").click();
    await clean(w);
    assert.equal(await b(w, "采用建议").count(), 0, "暂跳最后一项应撤下失效建议");
    await w.getByRole("dialog", { name: "任务列表" }).waitFor();
    await w.getByRole("dialog").getByRole("button", { name: /暂跳/ }).click();
    await clean(w);
    await b(w, "曼哈顿规整").click();
    await b(w, "查看建议").click();
    await b(w, "采用建议").click();
    await finalize(w, "保留第二角至第三角的短墙，仅作测试。");
    const result = join(root, "both.panoresult");
    const report = await exportResult(active, result);
    assert.equal(report.items.length, 2);
    const [a, c] = report.items.map((item) => item.revisions[0]);
    const [small, single, preview] = a.previews;
    assert.equal(small.options.method, "gentle");
    assert.deepEqual(small.actions, ["shown", "dismissed"]);
    assert.equal(single.options.method, "right");
    assert.deepEqual(single.actions, ["shown", "accepted", "undone"]);
    assert.deepEqual(preview.input, small.input);
    assert.deepEqual(preview.actions, ["shown", "accepted", "undone", "redone"]);
    assert.equal(preview.options.method, "range");
    assert.deepEqual(
      preview.options.edges,
      [10, 0, 1].map((i) => preview.input.pairs[i].id),
    );
    assert.equal(a.ring.pairs.length, oblique.length);
    for (const index of [4, 5]) {
      assert.ok(a.ring.pairs[index].locked);
      assert.deepEqual(a.ring.pairs[index], preview.input.pairs[index]);
    }
    assert.equal(c.ring.pairs.length, alcove.length);
    checkStructure(preview.input, a.ring);
    checkStructure(c.previews[1].input, c.ring);
    assert.deepEqual(
      c.previews.map((p) => p.actions),
      [
        ["shown", "invalidated"],
        ["shown", "accepted"],
      ],
    );
    const point = c.ring.pairs.map(project);
    const diff = Math.hypot(point[1].x - point[2].x, point[1].z - point[2].z);
    assert.ok(diff > 0 && diff >= c.ring.pairs[1].baseline * 0.75);
    const projectFile = ProjectFile.open(path);
    try {
      const [received] = projectFile.receive([result]);
      assert.equal(received.added, 2);
      assert.equal(received.conflicts, 0);
      assert.ok(!received.error);
    } finally {
      projectFile.close();
    }
    if (process.env.PANO_CAPTURE) copyFileSync(path, resolve("tmp/flows/fit.panoproj"));
  },
);
