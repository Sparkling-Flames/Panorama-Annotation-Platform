import { spawnSync } from "node:child_process";
import { existsSync, globSync } from "node:fs";
import { runReported, saveReport } from "./report.mjs";
import { builds, verifyBuild } from "./build-info.mjs";

// A file-specific entry takes precedence over its parent folder.
const parts = {
  system: {
    src: ["main", "media", "validation", "storage/store", "packaging"],
    win: ["portable", "readonly", "closing"],
  },
  project: {
    src: ["project", "storage/project", "ui/Assignments", "ui/ProjectLibrary"],
    win: ["flow"],
  },
  worker: { src: ["app", "core", "storage/worker"], win: ["manual"] },
  editor: { src: ["editor"], win: ["preview"] },
  assist: { src: ["geometry", "core/history", "editor/Assistance"], win: ["structure", "flow"] },
  spaces: {
    src: ["allocation", "ui/TaskDialogs", "editor/projections"],
    win: ["spaces", "reports"],
  },
  review: { src: ["consensus", "evidence", "quality", "review"], win: ["mixed", "group"] },
};

const args = process.argv.slice(2);
const ci = args[0] === "--ci";
const report = args[0] === "--report";
const windows = ci || args[0] === "--windows";
if (windows || report) args.shift();
const selected = new Set(args.length ? args : Object.keys(parts));
for (const part of selected) {
  if (!Object.hasOwn(parts, part)) throw Error("可选测试组 " + Object.keys(parts).join(", "));
}

const results = [];
function run(args, suite) {
  if (report) return results.push(...runReported(args, suite));
  const result = spawnSync(process.execPath, args, { stdio: "inherit", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (!windows) {
  const owner = new Map();
  for (const [part, { src }] of Object.entries(parts)) {
    for (const key of src) owner.set(key, part);
  }
  const files = globSync(["src/**/*.test.ts", "src/**/*.test.tsx", "tests/packaging.test.mjs"])
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => {
      const name = file.slice(file.indexOf("/") + 1, file.lastIndexOf(".test."));
      const group = owner.get(name) ?? owner.get(name.split("/")[0]);
      if (!group) throw Error("请在 tests/run.mjs 中分组 " + file);
      return selected.has(group);
    });
  const node = files.filter((file) => !file.endsWith(".tsx"));
  const ui = files.filter((file) => file.endsWith(".tsx"));
  if (node.length) run(["--test", "--test-concurrency=3", ...node], "逻辑");
  if (ui.length) run(["node_modules/vitest/vitest.mjs", "run", "--pool=threads", ...ui], "组件");
  if (
    report &&
    selected.has("review") &&
    (process.env.PANO_HISTORY || existsSync("dist/管理者试用/历史标注复核.panoproj"))
  )
    run(["--test", "tests/history.test.mjs"], "历史回放");
}
let programs = [];
if (windows || report) {
  try {
    programs = builds();
    verifyBuild(programs);
  } catch (error) {
    if (report)
      saveReport(
        [
          ...results,
          {
            suite: "Windows",
            name: "程序版本或安装目录检查失败，未执行 Windows 流程",
            status: "failed",
          },
        ],
        selected,
        Object.keys(parts),
        programs,
      );
    throw error;
  }
  const cases = new Set(
    ci ? ["portable", "mixed"] : [...selected].flatMap((part) => parts[part].win),
  );
  run(
    [
      "--test",
      "--test-concurrency=1",
      ...Array.from(cases, (name) => "tests/" + name + ".test.mjs"),
    ],
    "Windows",
  );
}
if (report) saveReport(results, selected, Object.keys(parts), programs);
