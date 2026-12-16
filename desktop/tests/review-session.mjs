import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  button as b,
  startApp,
  clean,
  createProject,
  beginAllocation,
  issueTasks,
  beginTask,
  cleanup,
  drawPairs,
  exportResult,
} from "./windows.mjs";

export async function reviewSession(
  t,
  scene,
  answer,
  { manual = false, count = 3, afterClose } = {},
) {
  const root = mkdtempSync(join(tmpdir(), "PanoReview-"));
  let worker, owner;
  t.after(() => cleanup(root, worker, owner));
  const path = join(root, "回件演练.panoproj");
  const codes = Array.from({ length: count }, (_, i) => "TEST-0" + (i + 1));
  owner = await startApp("PanoProject", root, 1536, 900);
  await createProject(owner, path, "脚本演练 · 多人复核");
  const modal = await beginAllocation(owner, [scene.image], codes);
  if (manual) await modal.getByLabel("纯手工").check();
  await modal.getByLabel("目标空间").fill(scene.target ?? (manual ? "四角房间" : "壁炉所在房间"));
  await modal.getByLabel("标注说明").fill("留意短墙与中间角。");
  const packs = await issueTasks(owner, root, codes);
  const page = owner.page;
  await b(page, "关闭项目").click();
  const results = [];
  for (const [i, pack] of packs.entries()) {
    worker = await startApp("PanoLabel", join(root, "test" + i), 1440, 900);
    await beginTask(worker, pack);
    const w = worker.page;
    const width = await drawPairs(w, answer(i));
    await b(w, "闭合轮廓").click();
    await afterClose?.(w, i, width);
    await b(w, "检查并定稿").click();
    await b(w, "确认定稿").click();
    await w.getByText("已定稿", { exact: true }).first().waitFor();
    const file = join(root, "test" + i + ".panoresult");
    await exportResult(worker, file);
    results.push(file);
    await worker.close();
  }
  await owner.pick(path);
  await b(page, "打开项目").click();
  await clean(page);
  return { root, owner, page, path, results, codes };
}
