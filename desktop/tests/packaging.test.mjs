import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { unzipSync } from "fflate";
import { PNG } from "pngjs";
import { _electron as electron } from "playwright";
import { archivePortable } from "../scripts/distribution.mjs";
import { RELEASE } from "../src/contracts.ts";
import { readPackage } from "../src/media/index.ts";
import { ProjectFile } from "../src/storage/project.ts";
import { cleanup, startApp } from "./windows.mjs";

test("演练首窗超时会关闭已启动的程序", async (t) => {
  const root = mkdtempSync(join(process.cwd(), "pano-launch-"));
  t.after(() => cleanup(root));
  const close = t.mock.fn(async () => {});
  const launch = t.mock.method(electron, "launch", async () => ({
    firstWindow: () => Promise.reject(Error("window timeout")),
    close,
  }));
  await assert.rejects(startApp("PanoLabel", root), /window timeout/);
  assert.equal(launch.mock.calls[0].arguments[0].offline, true);
  assert.equal(close.mock.callCount(), 1);
});

test("一端关闭检查失败仍清理另一端及工作区", async (t) => {
  const root = mkdtempSync(join(process.cwd(), "pano-cleanup-"));
  t.after(() => cleanup(root));
  const next = {
    page: { isClosed: () => false },
    app: { evaluate: async () => {} },
    capture: async () => {},
    close: t.mock.fn(async () => {}),
  };
  const failed = { ...next, close: () => Promise.reject(Error("page error")) };
  await assert.rejects(cleanup(root, failed, next), /page error/);
  assert.equal(next.close.mock.callCount(), 1);
  assert.equal(existsSync(root), false);
});

test("repacking the Windows program keeps local data on disk and out of the ZIP", (t) => {
  const root = mkdtempSync(join(process.cwd(), "pano-pack-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
  const app = "PanoLabel";
  const zip = join(root, "release.zip");
  const allowed = [
    "PanoLabel.exe",
    "README.txt",
    "THIRD-PARTY.txt",
    "locales/en-US.pak",
    "resources/app/main.cjs",
  ];
  const privateFiles = [
    "user.panotask",
    "answer.panoresult",
    "test.panoproj",
    "locales/notes.txt",
    "resources/app/previous.js",
  ];
  for (const file of [...allowed, ...privateFiles]) {
    const path = join(root, app, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file);
  }
  archivePortable(root, app, allowed, zip);
  const entries = unzipSync(readFileSync(zip));
  assert.ok(entries[app + "/"], "the ZIP includes the program's top directory");
  assert.deepEqual(
    Object.keys(entries)
      .filter((filename) => !filename.endsWith("/"))
      .sort(),
    allowed.map((filename) => app + "/" + filename).sort(),
  );
  for (const file of privateFiles) assert.equal(readFileSync(join(root, app, file), "utf8"), file);
});

test("多空间练习单独制包，项目与两份空白任务匹配，测试点位留在本机", (t) => {
  const root = mkdtempSync(join(process.cwd(), "pano-spaces-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
  const image = join(root, "sample.png");
  writeFileSync(image, PNG.sync.write(new PNG({ width: 256, height: 128 })));
  const targets = ["A", "B", "C"].map((label, i) => ({ label, anchor: { u: i / 3, v: 0.5 } }));
  const config = join(root, "spaces.json");
  writeFileSync(
    config,
    JSON.stringify({
      doorway: { image, targets: targets.slice(0, 2), a: "PRIVATE_CLICKS" },
      candidate: { image, targets, b: "PRIVATE_CLICKS" },
    }),
  );
  execFileSync(process.execPath, ["scripts/example.mjs", "--zip", root, "--spaces"], {
    env: { ...process.env, PANO_SPACES: config, PANO_SCENES: join(root, "missing.json") },
    windowsHide: true,
  });
  const zip = join(root, "PanoSpaces-" + RELEASE + ".zip");
  execFileSync("tar.exe", ["-xf", zip, "-C", root], { windowsHide: true });
  const dir = join(root, "Spaces");
  const project = ProjectFile.open(join(dir, "Spaces.panoproj"));
  const state = project.state;
  project.close();
  assert.equal(state.received.length, 0);
  assert.ok(!JSON.stringify(state).includes("PRIVATE_CLICKS"));
  const files = readdirSync(dir).sort();
  const packs = files.filter((key) => key.endsWith(".panotask"));
  assert.deepEqual(files, [...packs, "README.txt", "Spaces.panoproj"]);
  const manifests = packs.map((key) => readPackage(join(dir, key)).manifest);
  assert.deepEqual(
    manifests,
    state.packages.toSorted((a, b) => a.participantId.localeCompare(b.participantId)),
  );
  assert.deepEqual(
    manifests.map((p) => [p.participantId, p.tasks[0].space.kind, p.tasks.length]),
    [
      ["DEMO-C", "candidate", 3],
      ["DEMO-D", "doorway", 2],
    ],
  );
});
