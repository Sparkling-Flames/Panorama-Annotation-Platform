import { apps, version, windows } from "./build.mjs";
import { existsSync, mkdirSync, writeFileSync, copyFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { brandExecutable } from "./branding.mjs";
import { archivePortable, thirdPartyNotices } from "./distribution.mjs";
const require = createRequire(import.meta.url);
const electron = require("electron");
const runtime = path.dirname(electron);

if (process.platform !== "win32" || process.arch !== "x64") {
  throw new Error("Build these portable Windows packages on Windows x64.");
}
const licenses = thirdPartyNotices("node_modules");
const zipRequested = !process.argv.includes("--no-zip");
const applicationFiles = [
  "app.css",
  "app.js",
  "engine.cjs",
  "index.html",
  "main.cjs",
  "package.json",
  "preload.cjs",
].map((file) => "resources/app/" + file);
// Pinned Electron Windows runtime, excluding its example app.
const runtimeFiles = [
  "chrome_100_percent.pak",
  "chrome_200_percent.pak",
  "d3dcompiler_47.dll",
  "dxcompiler.dll",
  "electron_wer.dll",
  "ffmpeg.dll",
  "icudtl.dat",
  "LICENSE",
  "LICENSES.chromium.html",
  "resources.pak",
  "snapshot_blob.bin",
  "v8_context_snapshot.bin",
  "version",
  "vk_swiftshader_icd.json",
  "vk_swiftshader.dll",
  "vulkan-1.dll",
  ...readdirSync(path.join(runtime, "locales"))
    .filter((file) => /^[a-z]{2,3}(?:-[A-Z0-9]+)?\.pak$/.test(file))
    .map((file) => "locales/" + file),
];
for (const [role, name] of Object.entries(apps)) {
  const out = path.join(windows, name);
  const exe = path.join(out, name + ".exe");
  mkdirSync(path.join(out, "locales"), { recursive: true });
  copyFileSync(electron, exe);
  await brandExecutable(exe, role, version);
  for (const file of runtimeFiles) {
    copyFileSync(path.join(runtime, file), path.join(out, file));
  }
  writeFileSync(path.join(out, "THIRD-PARTY.txt"), licenses);
  copyFileSync("../LICENSE", path.join(out, "PanoLayout-LICENSE.txt"));
  const help = path.join("help", role + ".txt");
  if (zipRequested || existsSync(help)) copyFileSync(help, path.join(out, "README.txt"));
  if (zipRequested) {
    mkdirSync("dist/release", { recursive: true });
    const zip = path.resolve("dist/release", name + "-" + version + "-win-x64.zip");
    archivePortable(
      windows,
      name,
      [name + ".exe", "README.txt", "PanoLayout-LICENSE.txt", "THIRD-PARTY.txt", ...runtimeFiles, ...applicationFiles],
      zip,
    );
    console.log("Packed", zip);
  }
}
