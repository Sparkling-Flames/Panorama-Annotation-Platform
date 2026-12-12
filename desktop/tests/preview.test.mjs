import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectFile } from "../src/storage/project.ts";
import { WorkFile } from "../src/storage/worker.ts";
import {
  button as b,
  startApp,
  visiblePhoto,
  imageClicks,
  beginTask,
  cleanup,
  unpackExample,
  exportResult,
} from "./windows.mjs";

function checkExample(root, { dir, project, assisted, manual }) {
  assert.equal(readdirSync(dir).length, 4);
  assert.match(readFileSync(join(dir, "README.txt"), "utf8"), /DEMO-A/);
  const db = ProjectFile.open(project);
  try {
    assert.equal(db.state.received.length, 0);
    assert.equal(db.state.packages.length, 2);
    for (const [participant, path, assist] of [
      ["DEMO-A", assisted, true],
      ["DEMO-M", manual, false],
    ]) {
      const work = WorkFile.import(join(root, "workspace"), path);
      try {
        const { manifest, consent } = work.state;
        assert.equal(consent, null);
        assert.deepEqual(
          manifest,
          db.state.packages.find((m) => m.participantId === participant),
        );
        assert.equal(manifest.tasks.length, 3);
        for (const job of manifest.tasks) {
          assert.equal(job.assist, assist);
          assert.equal(job.purpose, "trial");
          assert.ok(!job.source);
        }
      } finally {
        work.close();
      }
    }
  } finally {
    db.close();
  }
}

test("ED2 ED5 练习包跨缝原点、真实 WebGL 中断、恢复与二维交回", { timeout: 150000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "PanoContext-"));
  let active;
  t.after(() => cleanup(root, active));
  const example = unpackExample(root);
  checkExample(root, example);
  active = await startApp("PanoLabel", root);
  const p = active.page;
  await beginTask(active, example.assisted);
  const { width, click } = await imageClicks(p);
  // Deliberately straddle the seam to exercise the periodic coordinate system, not ground truth.
  await click(0.99, 0.3);
  assert.equal(await p.locator(".save-label").innerText(), "当前操作未保存");
  await click(0.01, 0.74);
  await click(0.25, 0.3);
  await click(0.25, 0.74);
  await b(p, "三维").click();
  await b(p, "白模").waitFor();
  const canvas = p.locator(".pe-model canvas");
  const loss = async () => {
    const sent = await canvas.evaluate((element) => {
      const ext = element.getContext("webgl2")?.getExtension("WEBGL_lose_context");
      if (!ext) return false;
      ext.loseContext();
      return true;
    });
    assert.ok(sent, "当前显卡未提供 WEBGL_lose_context");
    await p.getByText(/WebGL 连接中断/).waitFor();
  };
  await loss();
  await click(0.5, 0.3);
  await click(0.5, 0.74);
  await b(p, "选择第 3 个角").waitFor();
  await b(p, "撤销").click();
  assert.equal(await b(p, "选择第 3 个角").count(), 0);
  await b(p, "重做").click();
  await b(p, "选择第 3 个角").waitFor();
  await b(p, "重试").click();
  await b(p, "线框").click();
  assert.ok(await canvas.evaluate((c) => !c.getContext("webgl2").isContextLost()));
  await loss();
  await b(p, "俯视图").click();
  await b(p, "检查并定稿").click();
  const modal = p.getByRole("dialog");
  await modal.getByLabel("部分", { exact: true }).check();
  await modal.locator("textarea").fill("跨缝及中断测试，非完整轮廓。");
  await b(modal, "按部分作答定稿").click();
  await p.getByText("已定稿", { exact: true }).first().waitFor();
  const file = join(root, "seam.panoresult");
  const answer = (await exportResult(active, file)).items[0].revisions[0];
  assert.equal(answer.ring.pairs.length, 3);
  assert.equal(answer.outcome, "partial");
  assert.deepEqual(answer.previews, []);
  const first = answer.ring.pairs[0];
  assert.ok(
    Math.abs(first.top.u - 0.99) < 2 / width && Math.abs(first.bottom.u - 0.01) < 2 / width,
  );
  assert.equal(first.top.u, first.top.original.u);
  assert.equal(first.bottom.u, first.bottom.original.u);

  // Separate failure test on the saved view. A stricter document policy prevents
  // future image fetches without replacing the image loader or the 3D renderer.
  await b(p, "知道了").click();
  await visiblePhoto(p);
  await b(p, "三维").click();
  await b(p, "白模").waitFor();
  const probe = await p.evaluateHandle(() => {
    const result = { blocked: "" };
    document.addEventListener(
      "securitypolicyviolation",
      (e) => {
        result.blocked = e.effectiveDirective;
      },
      { once: true },
    );
    const policy = document.createElement("meta");
    policy.httpEquiv = "Content-Security-Policy";
    policy.content = "img-src 'none'";
    document.head.append(policy);
    return result;
  });
  await b(p, "纹理").click();
  await p.getByText("纹理不可用，已切回白模", { exact: true }).waitFor({ timeout: 7500 });
  assert.equal(await probe.evaluate((value) => value.blocked), "img-src");
  await probe.dispose();
  await b(p, "白模").click();
  await visiblePhoto(p);
});
