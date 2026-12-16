import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { scenes } from "../scripts/scenes.mjs";
import {
  beginAllocation,
  beginTask,
  button as b,
  cleanup,
  createProject,
  drawPairs,
  exportResult,
  importResults,
  issueTasks,
  startApp,
} from "./windows.mjs";

test("ED6 普通任务 · 零点 OOS 和保留一角的门洞报告分别交回", { timeout: 120000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "PanoReports-"));
  let owner, worker;
  t.after(() => cleanup(root, owner, worker));
  owner = await startApp("PanoProject", root);
  await createProject(owner, join(root, "reports.panoproj"), "特殊情况演练");
  const codes = ["CASE-01"];
  await beginAllocation(owner, [scenes.room.image, scenes.oblique.image], codes);
  const [task] = await issueTasks(owner, root, codes);
  worker = await startApp("PanoLabel", root);
  await beginTask(worker, task);
  const w = worker.page;
  await b(w, "OOS").click();
  await w.getByLabel("关键结构证据不足").check();
  await b(w, "确认 OOS 定稿").click();
  await w.getByText("已定稿", { exact: true }).first().waitFor();
  await b(w, "下一项").click();
  await b(w, "任务列表").filter({ hasText: "2 / 2" }).waitFor();
  await drawPairs(w, scenes.oblique.points.slice(0, 1));
  await b(w, "门洞").click();
  await b(w, "确认门洞定稿").click();
  await w.getByText("2 / 2 已定稿").waitFor();
  const out = join(root, "reports.panoresult");
  const { items } = await exportResult(worker, out);
  const results = items.map((item) => item.revisions[0]);
  assert.deepEqual(
    results.map((r) => r.report),
    [{ kind: "oos", reason: "evidence" }, { kind: "doorway" }],
  );
  assert.deepEqual(
    results.map((r) => r.ring.pairs.length),
    [0, 1],
  );
  await importResults(owner, out);
  for (const text of ["OOS · 关键结构证据不足", "门洞交界"])
    await owner.page.getByText(text, { exact: true }).first().waitFor();
});
