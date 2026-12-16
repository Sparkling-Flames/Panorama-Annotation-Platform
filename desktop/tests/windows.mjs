import { _electron as electron } from "playwright";
import { basename, resolve, join } from "node:path";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { RELEASE } from "../src/contracts.ts";
import assert from "node:assert/strict";
import { PNG } from "pngjs";
import { appDir } from "./build-info.mjs";
export { appDir };

export const button = (page, name) => page.getByRole("button", { name, exact: true });
export async function checkRuntime(app, name) {
  const identity = await app.evaluate(({ app }) => [app.getName(), app.getVersion()]);
  assert.deepEqual(identity, [name, RELEASE], "启动程序与源码版本不符");
}
export const clean = (page) =>
  page.locator(".veil.busy").waitFor({ state: "hidden", timeout: 90000 });

export async function createProject(owner, file, title) {
  const page = owner.page;
  await owner.pick(file);
  await button(page, "新建项目").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("项目名称").fill(title);
  await button(dialog, "创建并保存").click();
  await clean(page);
}

export async function beginAllocation(owner, images, codes) {
  const page = owner.page;
  await owner.pick(...images);
  await button(page, "导入全景").first().click();
  await clean(page);
  for (const image of images)
    await page.getByText(basename(image), { exact: true }).first().waitFor();
  await button(page, "分配任务").click();
  const modal = page.getByRole("dialog");
  await modal.getByLabel("参与者代号").fill(codes.join(", "));
  return modal;
}

// Each scenario starts with an empty output folder. Match codes, never filesystem order.
export async function issueTasks(owner, root, codes) {
  const modal = owner.page.getByRole("dialog");
  await owner.pick(root);
  await button(modal, "生成个人任务包").click();
  await clean(owner.page);
  await modal.waitFor({ state: "hidden" });
  const files = readdirSync(root).filter((n) => n.endsWith(".panotask"));
  assert.equal(files.length, codes.length);
  return codes.map((code) => {
    const matches = files.filter((n) => n.startsWith(code + "-"));
    assert.equal(matches.length, 1, code);
    return join(root, matches[0]);
  });
}

export async function importResults(owner, ...files) {
  await owner.pick(...files);
  await button(owner.page, "导入结果").click();
  await clean(owner.page);
}

// Waiting for the SVG element alone can race the local decode of a large photograph.
export async function visiblePhoto(page) {
  const panorama = page.locator('svg[data-testid="panorama"][aria-disabled="false"]');
  await panorama.waitFor({ timeout: 60000 });
  const { data } = PNG.sync.read(await panorama.screenshot());
  // A dark room may have few bright pixels. Compare with the actual blank canvas.
  const [red, green, blue] = await panorama.evaluate((svg) =>
    getComputedStyle(svg.parentElement).backgroundColor.match(/\d+/g).map(Number),
  );
  let photoPixels = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (Math.abs(data[i] - red) + Math.abs(data[i + 1] - green) + Math.abs(data[i + 2] - blue) > 36)
      photoPixels++;
  }
  assert.ok(photoPixels > (data.length / 4) * 0.1, "全景背景尚未显示");
  return panorama;
}

// Coordinates here come from the test photographs, independently of the editor's projection code.
export async function imageClicks(page) {
  const box = await (await visiblePhoto(page)).boundingBox();
  const width = Math.min(box.width, box.height * 2);
  const position = (u, v) => [
    box.x + box.width / 2 + (u - 0.5) * width,
    box.y + box.height / 2 + ((v - 0.5) * width) / 2,
  ];
  return { width, position, click: (u, v) => page.mouse.click(...position(u, v)) };
}

export async function drawPairs(page, points) {
  const { width, click } = await imageClicks(page);
  for (const [x, top, bottom] of points) {
    await click(x / 1024, top / 512);
    await click((x + 1) / 1024, bottom / 512);
  }
  return width;
}

export function unpackExample(root) {
  const zip =
    process.env.PANO_EXAMPLE_ZIP || resolve("dist/release/PanoExample-" + RELEASE + ".zip");
  assert.ok(existsSync(zip), "找不到发行练习 ZIP，请先生成练习包");
  execFileSync("tar.exe", ["-xf", zip, "-C", root], { windowsHide: true });
  const dir = join(root, "Example");
  const files = readdirSync(dir);
  const task = (id) => {
    const name = files.find((file) => file.startsWith(id + "-") && file.endsWith(".panotask"));
    assert.ok(name, "缺少练习包 " + id);
    return join(dir, name);
  };
  return {
    dir,
    project: join(dir, "Example.panoproj"),
    manual: task("DEMO-M"),
    assisted: task("DEMO-A"),
  };
}

export async function beginTask(app, task) {
  await app.pick(task);
  await button(app.page, "打开任务包").click();
  await button(app.page, "确认并开始").click({ timeout: 75000 });
}

export async function exportResult(app, path) {
  await app.pick(path);
  await button(app.page, "导出结果").click();
  await button(app.page.getByRole("dialog"), "保存结果文件").click();
  await app.page.getByText("已导出到本机", { exact: true }).waitFor();
  return JSON.parse(readFileSync(path, "utf8"));
}

// On an assertion failure the editor may still contain a half pair.
export async function closeAfterTest(instance) {
  if (!instance || instance.page.isClosed()) return;
  if (process.env.PANO_CAPTURE === "debug") await instance.capture("last").catch(() => {});
  await instance.app
    .evaluate(({ dialog }) => {
      dialog.showMessageBoxSync = () => 1;
    })
    .catch(() => {});
  await instance.close();
}

export async function cleanup(root, ...running) {
  const closed = await Promise.allSettled(running.map(closeAfterTest));
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  for (const result of closed) if (result.status === "rejected") throw result.reason;
}

export async function startApp(name, root, width = 1366, height = 768, installDir = appDir) {
  const env = { ...process.env, PATH: process.env.SystemRoot + "\\System32", NODE_PATH: "" };
  delete env.ELECTRON_RUN_AS_NODE;
  const folder = join(root, name);
  mkdirSync(folder, { recursive: true });
  const app = await electron.launch({
    executablePath: resolve(installDir, name, name + ".exe"),
    cwd: folder,
    env,
    offline: true,
    args: ["--user-data-dir=" + join(folder, "独立工作区")],
    timeout: 45000,
  });
  let page;
  const errors = [],
    remote = [];
  try {
    page = await app.firstWindow({ timeout: 20000 });
    page.setDefaultTimeout(20000);
    page.on("pageerror", (error) => {
      errors.push(error.message);
      console.warn(error.message);
    });
    page.on("request", (req) => {
      if (/^https?:|^wss?:/.test(req.url())) remote.push(req.url());
    });
    await page.waitForURL("pano://studio/index.html");
    await checkRuntime(app, name);
    await app.evaluate(
      ({ BrowserWindow }, size) => {
        const w = BrowserWindow.getAllWindows()[0];
        w.setContentSize(...size);
      },
      [width, height],
    );
    await page.locator("[data-role]").waitFor();
    if (process.env.PANO_CAPTURE) mkdirSync(resolve("tmp/flows"), { recursive: true });
  } catch (error) {
    await app.close().catch(() => {});
    throw error;
  }
  return {
    app,
    page,
    async capture(tag) {
      if (process.env.PANO_CAPTURE)
        await page.screenshot({ path: resolve("tmp/flows", name + "-" + tag + ".png") });
    },
    // Capture only fresh, scripted exercises, never a developer's existing project.
    async exercise(file, tag) {
      if (!process.env.PANO_CAPTURE) return;
      await this.close();
      copyFileSync(file, resolve("tmp/flows", tag + ".panoproj"));
    },
    async close() {
      await app.close();
      assert.deepEqual(errors, []);
      assert.deepEqual(remote, []);
    },
    // Only supply file chooser answers. The packaged code reads and writes real files.
    async pick(...paths) {
      await app.evaluate(({ dialog }, paths) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths });
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: paths[0] });
      }, paths);
    },
  };
}
