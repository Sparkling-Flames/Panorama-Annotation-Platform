import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { handleWork } from "./workerEngine.ts";

test("WR1/EX4 不接受绕开系统对话框的路径或没有打开任务的编辑", (t) => {
  const folder = mkdtempSync(join(process.cwd(), "pano-ipc-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  assert.deepEqual(handleWork({ action: "list", folder }), []);
  assert.throws(() => handleWork({ action: "resume", folder, data: "../not-my-file.panowork" }));
  assert.throws(() => handleWork({ action: "save", data: {} }));
  assert.deepEqual(readdirSync(folder), []);
});
