import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron as electron } from "playwright";
import { PNG } from "pngjs";
import { ProjectFile } from "../src/storage/project.ts";
import { appDir, button, cleanup, startApp, checkRuntime } from "./windows.mjs";

test("EX2 多行素材卡片可滚动到末图，缩略图和名称不被压扁", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "PanoGrid-"));
  let owner;
  t.after(() => cleanup(root, owner));
  const file = path.join(root, "gallery.panoproj");
  // The expected image is keyed by its file name, independent of card order.
  const swatches = new Map();
  for (let i = 0; i < 36; i++) {
    const rgb = [32 + 36 * (i % 6), 32 + 36 * Math.floor(i / 6), 164];
    const image = new PNG({ width: 256, height: 128 });
    for (let k = 0; k < image.data.length; k += 4) image.data.set([...rgb, 255], k);
    const name = "room-" + String(i).padStart(2, "0") + ".png";
    writeFileSync(path.join(root, name), PNG.sync.write(image));
    swatches.set(name, rgb);
  }
  const project = ProjectFile.create(file, "Gallery");
  try {
    project.addImages([...swatches.keys()].map((name) => path.join(root, name)));
  } finally {
    project.close();
  }
  owner = await startApp("PanoProject", root);
  await owner.pick(file);
  await button(owner.page, "打开项目").click();
  const cards = owner.page.locator(".pano-card");
  await cards.nth(35).waitFor();
  assert.deepEqual((await cards.locator(".asset-caption b").allTextContents()).sort(), [
    ...swatches.keys(),
  ]);
  for (const card of [cards.first(), cards.nth(17), cards.last()]) {
    await card.scrollIntoViewIfNeeded();
    const caption = card.locator(".asset-caption b");
    const name = await caption.textContent();
    assert.ok(
      await caption.evaluate((el) => el.clientHeight > 0 && el.scrollWidth <= el.clientWidth),
      name + " 标题不可读",
    );
    const img = card.locator(".preview-media img");
    await img.evaluate((el) => el.decode());
    const { width, height, data } = PNG.sync.read(await img.screenshot());
    assert.ok(height > 30 && Math.abs(width / height - 2) < 0.05, name + " 缩略图比例异常");
    const center = 4 * (Math.floor(height / 2) * width + Math.floor(width / 2));
    assert.ok(
      swatches.get(name).every((v, i) => Math.abs(data[center + i] - v) < 12),
      name + " 缩略图与素材不符",
    );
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
    const executable = path.resolve(appDir, name, name + ".exe");
    assert.ok(existsSync(executable), name + " 免安装程序尚未生成");
    const root = mkdtempSync(path.join(tmpdir(), "pano-smoke-"));
    let app;
    t.after(async () => {
      try {
        await app?.close();
      } finally {
        rmSync(root, { recursive: true, force: true, maxRetries: 4 });
      }
    });
    const env = { ...process.env, PATH: process.env.SystemRoot + "\\System32", NODE_PATH: "" };
    delete env.ELECTRON_RUN_AS_NODE;
    app = await electron.launch({
      executablePath: executable,
      cwd: root,
      offline: true,
      timeout: 20000,
      args: [
        "--user-data-dir=" + path.join(root, "本地数据"),
        "--disable-background-networking",
        "--force-device-scale-factor=2.4",
      ],
      env,
    });
    const remote = [];
    app.context().on("request", (req) => {
      if (/^(https?|wss?):/.test(req.url())) remote.push(req.url());
    });
    const page = await app.firstWindow({ timeout: 20000 });
    await page.waitForURL("pano://studio/index.html");
    await page.waitForLoadState("load");
    await checkRuntime(app, name);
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
