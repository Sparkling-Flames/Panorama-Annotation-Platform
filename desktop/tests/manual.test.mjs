import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scenes } from "../scripts/scenes.mjs";
import {
  button as b,
  startApp,
  visiblePhoto,
  drawPairs,
  cleanup,
  unpackExample,
  beginTask,
  exportResult,
} from "./windows.mjs";

test(
  "EX1/WR1/MA1/WR3 实图手工强退续画、部分稿、换工作区恢复、补全修订回收",
  { timeout: 300000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), "PanoManual-"));
    const file = join(root, "part.panoresult");
    let active;
    t.after(() => cleanup(root, active));
    const { manual: task, project: path } = unpackExample(root);
    const { points } = scenes.room;
    active = await startApp("PanoLabel", root);
    let w = active.page;
    const profile = await active.app.evaluate(({ app }) => app.getPath("userData"));
    const workspace = await w.locator(".home-path .clip").innerText();
    await beginTask(active, task);
    await drawPairs(w, points.slice(0, 1));
    assert.equal(await b(w, "曼哈顿规整").count(), 0);
    assert.equal(await w.getByText(/全景加载失败/).count(), 0);
    await w.locator('[data-part="top"]').first().waitFor();
    await w.getByText("本机已保存", { exact: true }).waitFor();
    const disconnected = new Promise((resolve) => active.app.once("close", resolve));
    await active.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await disconnected;
    active = undefined;
    // The remembered workspace is no longer a directory. Re-select the original to recover.
    writeFileSync(join(profile, "work-folder.json"), JSON.stringify(task));
    active = await startApp("PanoLabel", root);
    w = active.page;
    await w.getByRole("alert").waitFor();
    await active.pick(workspace);
    await b(w, "切换目录").click();
    await w.locator(".local-record").first().click();
    await w.locator('[data-part="top"]').first().waitFor();
    await b(w, "撤销").click();
    assert.equal(await w.locator('[data-part="top"]').count(), 0);
    await b(w, "重做").click();
    await b(w, "检查并定稿").click();
    const dialog = w.getByRole("dialog");
    assert.equal(await b(dialog, "确认定稿").isDisabled(), true);
    await dialog.getByLabel("部分", { exact: true }).check();
    await dialog.locator("textarea").fill("手工断点恢复验收");
    await b(dialog, "按部分作答定稿").click();
    await w.getByText("已定稿", { exact: true }).waitFor();
    const item = (await exportResult(active, file)).items[0].revisions[0];
    assert.equal(item.outcome, "partial");
    assert.equal(item.ring.pairs.length, 1);
    assert.deepEqual(item.previews, []);
    assert.equal(item.note, "手工断点恢复验收");
    await b(w, "知道了").click();
    await w.getByRole("button", { name: /新建修订/ }).click();
    await b(w, "取消修订").waitFor();
    const copy = join(root, "revision.panobackup");
    await active.pick(copy);
    await b(w, "任务包选项").click();
    await b(w, "另存恢复副本").click();
    await w
      .getByText(/恢复副本已保存/)
      .first()
      .waitFor();
    await active.close();
    active = undefined;

    // A different user data directory has no local record. Supply both original and backup.
    active = await startApp("PanoLabel", join(root, "另一工作区"));
    w = active.page;
    await active.app.evaluate(
      ({ dialog }, paths) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [paths.shift()] });
      },
      [task, copy],
    );
    await b(w, "从副本恢复").click();
    await b(w, "取消修订").waitFor({ timeout: 60000 });
    assert.equal(await b(w, "曼哈顿规整").count(), 0);
    await w.locator('[data-part="top"]').first().waitFor();
    await drawPairs(w, points.slice(1));
    await b(w, "闭合轮廓").click();
    await b(w, "检查并定稿").click();
    await w.getByRole("dialog").getByLabel("完整", { exact: true }).check();
    await w.getByRole("dialog").locator("textarea").fill("换工作区补全，含推测角，仅作测试");
    await b(w, "确认定稿").click();
    await w.getByText("已定稿", { exact: true }).first().waitFor();
    const all = join(root, "full.panoresult");
    const [first, updated] = (await exportResult(active, all)).items[0].revisions;
    assert.deepEqual(first, item);
    assert.equal(updated.parentId, first.id);
    assert.equal(updated.ring.pairs.length, points.length);
    assert.equal(updated.outcome, "complete");
    assert.deepEqual(updated.previews, []);
    await active.close();
    active = undefined;
    active = await startApp("PanoProject", root);
    const p = active.page;
    await active.pick(path);
    await b(p, "打开项目").click();
    await p.locator(".veil.busy").waitFor({ state: "hidden" });
    await active.pick(file);
    await b(p, "导入结果").click();
    await b(p, "查看答卷").first().click();
    await visiblePhoto(p);
    await p.locator('[data-part="top"]').first().waitFor();
    await b(p, "答卷详情").click();
    await p.getByText("手工断点恢复验收", { exact: true }).first().waitFor();
    await p.keyboard.press("Escape");
    await b(p, "返回项目").first().click();
    await active.pick(all);
    await b(p, "导入结果").click();
    await b(p, "查看答卷").first().click();
    assert.equal(await p.getByLabel("答卷版本").locator("option").count(), 2);
  },
);
