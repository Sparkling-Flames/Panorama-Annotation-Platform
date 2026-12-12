import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  closeSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { scenes } from "../scripts/scenes.mjs";
import { button, startApp, drawPairs, unpackExample, beginTask, exportResult } from "./windows.mjs";

function powershell(script, env = {}) {
  return execFileSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference = 'Stop'\n" + script],
    { env: { ...process.env, ...env }, encoding: "utf8", windowsHide: true },
  ).trim();
}

// Playwright opens debugging ports. Sample TCP listeners in a separate normal
// launch, scoped to this temporary EXE and its packaged Chromium processes.
function checkNormalLaunch(executable, profile) {
  const report = powershell(
    `
    $exe = $env:PANO_PROBE_EXE
    $profileDir = $env:PANO_PROBE_HOME
    $title = [IO.Path]::GetFileName($exe)
    $env:PATH = "$env:SystemRoot\\System32"
    Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    $p = Start-Process -FilePath $exe -WorkingDirectory (Split-Path $exe) -WindowStyle Hidden -PassThru -ArgumentList ('--user-data-dir="' + $profileDir + '"')
    try {
      if (!$p.WaitForInputIdle(20000)) { throw "No UI" }
      $until = (Get-Date).AddSeconds(20)
      do {
        Start-Sleep -Milliseconds 450
        $instances = @(Get-CimInstance Win32_Process -Filter "Name = '$title'" | Where-Object { $_.ExecutablePath -eq $exe })
        if ($p.HasExited) { throw "Exited during startup" }
      } until (($instances.CommandLine -match '--type=renderer') -or (Get-Date) -gt $until)
      if (!($instances.CommandLine -match '--type=renderer')) { throw "No renderer" }
      Start-Sleep -Milliseconds 1500
      $owners = @(Get-CimInstance Win32_Process -Filter "Name = '$title'" | Where-Object { $_.ExecutablePath -eq $exe } | Select-Object -ExpandProperty ProcessId)
      if ($p.Id -notin $owners) { throw "Missing main process" }
      $listeners = @(Get-NetTCPConnection -State Listen | Where-Object { $_.OwningProcess -in $owners })
      if ($p.HasExited) { throw "Exited during inspection" }
      [pscustomobject]@{ processes = $owners.Count; listeners = $listeners.Count } | ConvertTo-Json -Compress
    } finally {
      if (!$p.HasExited) {
        $null = $p.CloseMainWindow()
        if (!$p.WaitForExit(10000)) { $p.Kill(); $p.WaitForExit() }
      }
      $p.Dispose()
    }
    `,
    { PANO_PROBE_EXE: executable, PANO_PROBE_HOME: profile },
  );
  const counts = JSON.parse(report);
  assert.ok(counts.processes >= 2);
  assert.equal(counts.listeners, 0);
  return counts;
}

test(
  "EX1 普通权限启动无 TCP 监听，只读目录和任务包可续画并导出",
  {
    skip: process.platform !== "win32",
    timeout: 240000,
  },
  async (t) => {
    const sid = powershell(`
    $user = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]::new($user)
    if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
      throw "Run in a non-elevated shell"
    }
    $user.User.Value
  `);
    assert.match(sid, /^S-1-[0-9-]+$/);
    const install = resolve(process.env.PANO_APP_DIR || "dist/windows");
    const root = mkdtempSync(join(tmpdir(), "PanoReadOnly-"));
    const source = join(root, "distribution");
    let locked = false;
    let active;
    t.after(async () => {
      try {
        if (active && !active.page.isClosed()) await active.close();
      } finally {
        if (locked)
          execFileSync("icacls.exe", [source, "/remove:d", "*" + sid], { windowsHide: true });
        rmSync(root, { recursive: true, force: true, maxRetries: 6 });
      }
    });
    mkdirSync(source);
    const names = ["PanoProject", "PanoLabel"];
    for (const name of names) {
      cpSync(join(install, name), join(source, name), { recursive: true });
    }
    const { assisted: task } = unpackExample(source);
    // A Windows read-only attribute on a directory does not deny creating files.
    // Apply an inheritable deny-write rule ONLY to the new throwaway copy.
    // Deny adding, writing and appending data and attributes without denying
    // SYNCHRONIZE, which generic W and normal read/execute access both include.
    execFileSync("icacls.exe", [source, "/deny", "*" + sid + ":(OI)(CI)(WD,AD,WEA,WA)"], {
      windowsHide: true,
    });
    locked = true;
    const denied = (e) => ["EPERM", "EACCES"].includes(e.code);
    assert.throws(() => closeSync(openSync(task, "r+")), denied);
    for (const name of names) {
      assert.throws(() => writeFileSync(join(source, name, "probe.tmp"), "test"), denied);
      const counts = checkNormalLaunch(
        join(source, name, name + ".exe"),
        join(root, "profile-" + name),
      );
      t.diagnostic(name + " " + JSON.stringify(counts));
    }
    active = await startApp("PanoLabel", root, 1366, 768, source);
    await beginTask(active, task);
    const page = active.page;
    await drawPairs(page, scenes.room.points.slice(0, 1));
    await page.locator('[data-part="top"]').first().waitFor();
    await page.getByText("本机已保存", { exact: true }).waitFor();
    await active.close();
    active = await startApp("PanoLabel", root, 1366, 768, source);
    await active.pick(task);
    const second = active.page;
    await button(second, "打开任务包").click();
    await second.locator('[data-part="top"]').first().waitFor({ timeout: 60000 });
    await button(second, "检查并定稿").click();
    const dialog = second.getByRole("dialog");
    await dialog.getByLabel("部分", { exact: true }).check();
    await dialog.locator("textarea").fill("只读任务包续画");
    await button(dialog, "按部分作答定稿").click();
    await second.getByText("已定稿", { exact: true }).waitFor();
    const result = join(root, "answer.panoresult");
    const submission = (await exportResult(active, result)).items[0].revisions[0];
    assert.equal(submission.ring.pairs.length, 1);
    assert.equal(submission.note, "只读任务包续画");
  },
);
