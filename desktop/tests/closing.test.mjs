import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { scenes } from "../scripts/scenes.mjs";
import { button as b, startApp, cleanup } from "./windows.mjs";
import { ProjectFile } from "../src/storage/project.ts";

test("EX2 导入请求仍挂起时关闭窗口不会中断任务", { timeout: 120000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "PanoGuard-"));
  const file = join(root, "project.panoproj");
  const sample = scenes.room.image;
  let active;
  t.after(() => cleanup(root, active));
  active = await startApp("PanoProject", root);
  await active.pick(file);
  const page = active.page;
  await b(page, "新建项目").click();
  await page.getByLabel("项目名称").fill("Guard integration");
  await b(page, "创建并保存").click();
  await b(page, "导入全景").first().waitFor();
  await active.app.evaluate(({ dialog, BrowserWindow }, sample) => {
    const window = BrowserWindow.getAllWindows()[0];
    dialog.showMessageBoxSync = (_owner, options) => {
      window.setTitle("blocked " + options.type);
      return 0;
    };
    dialog.showOpenDialog = async () => {
      // The import is pending until this file picker returns, irrespective of disk speed.
      window.close();
      return { canceled: false, filePaths: [sample] };
    };
  }, sample);
  await b(page, "导入全景").first().click();
  await page.getByText(basename(sample), { exact: true }).waitFor({ timeout: 40000 });
  assert.equal(
    await active.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle()),
    "blocked info",
  );
  await active.close();
  active = undefined;
  const reopened = ProjectFile.open(file);
  try {
    assert.equal(reopened.state.assets.length, 1);
  } finally {
    reopened.close();
  }
});
