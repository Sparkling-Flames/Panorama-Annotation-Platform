import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron as electron } from "playwright";
import { PNG } from "pngjs";
import { ProjectFile } from "../src/storage/project.ts";
import { button, cleanup, startApp } from "./windows.mjs";

test("EX2 多行素材卡片可滚动到末图，缩略图和名称不被压扁", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "PanoGrid-"));
  let owner;
  t.after(() => cleanup(root, owner));
  const file = path.join(root, "gallery.panoproj");
  const image = path.join(root, "room.png");
  writeFileSync(image, PNG.sync.write(new PNG({ width: 256, height: 128 })));
  const project = ProjectFile.create(file, "Gallery");
  try {
    project.addImages(Array(36).fill(image));
  } finally {
    project.close();
  }
  owner = await startApp("PanoProject", root);
  await owner.pick(file);
  await button(owner.page, "打开项目").click();
  const cards = owner.page.locator(".pano-card");
  await cards.nth(35).waitFor();
  for (const card of [cards.first(), cards.last()]) {
    await card.scrollIntoViewIfNeeded();
    assert.ok(
      await card.evaluate((el) => el.clientHeight >= el.scrollHeight),
      "素材卡片内容被裁切",
    );
    await card.locator(".asset-check").click();
    assert.equal(await card.locator(".asset-caption").getAttribute("aria-pressed"), "true");
  }
});

for (const [name, role, heading] of [
  ["PanoProject", "project", "新建项目"],
  ["PanoLabel", "worker", "打开任务包"],
]) {
  test("EX1 独立发行包首次离线启动 " + name, { timeout: 60000 }, async (t) => {
    const executable = path.resolve(
      process.env.PANO_APP_DIR || "dist/windows",
      name,
      name + ".exe",
    );
    assert.ok(existsSync(executable), name + " 免安装程序尚未生成");
    const root = mkdtempSync(path.join(tmpdir(), "pano-smoke-"));
    let app;
    t.after(async () => {
      await app?.close();
      rmSync(root, { recursive: true, force: true, maxRetries: 4 });
    });
    const env = { ...process.env, PATH: process.env.SystemRoot + "\\System32", NODE_PATH: "" };
    delete env.ELECTRON_RUN_AS_NODE;
    app = await electron.launch({
      executablePath: executable,
      cwd: root,
      timeout: 20000,
      args: [
        "--user-data-dir=" + path.join(root, "本地数据"),
        "--disable-background-networking",
        "--force-device-scale-factor=2.4",
      ],
      env,
    });
    const page = await app.firstWindow();
    await page.waitForURL("pano://studio/index.html");
    await page.waitForLoadState("load");
    const remote = [];
    page.on("request", (req) => {
      if (/^(https?|wss?):/.test(req.url())) remote.push(req.url());
    });
    await app.context().setOffline(true);
    await page.reload();
    await page
      .getByRole("button", { name: heading, exact: true })
      .first()
      .waitFor({ timeout: 10000 });
    const icon = page.locator(".brand img");
    assert.equal(await icon.count(), 1);
    await icon.evaluate((img) => img.decode());
    const src = await icon.getAttribute("src");
    assert.ok(src.startsWith("data:image/svg+xml"));
    assert.ok((await (await fetch(src)).text()).includes("<title>" + name + "</title>"));
    const info = await app.evaluate(({ app, BrowserWindow }) => {
      const prefs = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
      return {
        packaged: app.isPackaged,
        isolated: prefs.contextIsolation,
        sandbox: prefs.sandbox,
        node: prefs.nodeIntegration,
        path: app.getPath("userData"),
      };
    });
    assert.deepEqual(info, {
      packaged: true,
      isolated: true,
      sandbox: true,
      node: false,
      path: path.join(root, "本地数据"),
    });
    assert.match(page.url(), /^file:|^pano:/);
    assert.equal(await page.evaluate(() => typeof globalThis.require), "undefined");
    assert.equal(await page.locator("[data-role]").first().getAttribute("data-role"), role);
    assert.equal(
      await page
        .getByRole("button", { name: role === "worker" ? "新建项目" : "打开任务包", exact: true })
        .count(),
      0,
    );
    await page.getByRole("button", { name: "English", exact: true }).click();
    await page
      .getByRole("button", {
        name: role === "worker" ? "Open task package" : "New project",
        exact: true,
      })
      .first()
      .waitFor({ timeout: 5000 });
    assert.deepEqual(remote, []);
    const { area, size, minimum } = await app.evaluate(({ BrowserWindow, screen }) => {
      const main = BrowserWindow.getAllWindows()[0];
      return {
        area: screen.getPrimaryDisplay().workAreaSize,
        size: main.getSize(),
        minimum: main.getMinimumSize(),
      };
    });
    t.diagnostic(JSON.stringify({ area, size, minimum }));
    assert.ok(
      minimum[0] <= area.width && minimum[1] <= area.height,
      "最小尺寸应能放入缩放后的工作区",
    );
    assert.ok(size[0] <= area.width + 1 && size[1] <= area.height + 1, "首次启动应能看到整个窗口");
  });
}
