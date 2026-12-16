import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { RELEASE } from "../src/contracts.ts";

export const appDir =
  process.env.PANO_APP_DIR ||
  (existsSync("dist/windows/PanoProject/PanoProject.exe")
    ? "dist/windows"
    : "dist/windows-" + RELEASE);

// A resource-only rebuild can leave the old executable in place.
export function builds() {
  return ["PanoProject", "PanoLabel"].map((name) => {
    const folder = resolve(appDir, name);
    const exe = join(folder, name + ".exe");
    const pkg = JSON.parse(readFileSync(join(folder, "resources/app/package.json"), "utf8"));
    const version = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$ErrorActionPreference='Stop'; (Get-Item -LiteralPath $env:PANO_TEST_EXE).VersionInfo.ProductVersion",
      ],
      { encoding: "utf8", env: { ...process.env, PANO_TEST_EXE: exe }, windowsHide: true },
    ).trim();
    return { name, version, product: pkg.name, resource: pkg.version };
  });
}

export function verifyBuild(info) {
  for (const { name, version, product, resource } of info) {
    assert.equal(product, name, "程序身份不符");
    assert.equal(resource, RELEASE, name + " 资源版本与源码不符");
    assert.ok(
      version === RELEASE || version === RELEASE + ".0",
      name + " EXE 版本 " + version + " 与源码 " + RELEASE + " 不符",
    );
  }
}
