import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { RELEASE } from "../src/contracts.ts";

// Node's event stream preserves names, durations and skips without parsing console output.
export default async function* collect(events) {
  const rows = [];
  for await (const { type, data } of events) {
    if (type !== "test:pass" && type !== "test:fail") continue;
    const { name, details, skip, todo } = data;
    rows.push({
      name,
      ms: details.duration_ms,
      status: skip || todo ? "skipped" : type === "test:pass" ? "passed" : "failed",
      error: details.error?.message,
    });
  }
  yield JSON.stringify(rows);
}

export function runReported(args, suite) {
  const node = args[0] === "--test";
  args.splice(node ? 1 : 2, 0, node ? "--test-reporter=./tests/report.mjs" : "--reporter=json");
  console.log("正在运行", suite);
  const task = spawnSync(process.execPath, args, {
    encoding: "utf8",
    windowsHide: true,
    stdio: ["ignore", "pipe", "inherit"],
    maxBuffer: 8 * 1024 * 1024,
  });
  let rows = [];
  try {
    const result = JSON.parse(task.stdout);
    rows = node
      ? result
      : result.testResults.flatMap((file) =>
          file.assertionResults.map((test) => ({
            name: test.fullName,
            ms: test.duration,
            status: test.status,
            error: test.failureMessages?.join("\n"),
          })),
        );
  } catch (error) {
    console.error(task.error ?? error);
  }
  if (!rows.length || (task.status !== 0 && !rows.some((row) => row.status === "failed"))) {
    rows.push({ name: "执行器未正常完成，请查看终端", status: "failed" });
  }
  for (const row of rows) {
    row.suite = suite;
    if (row.status === "failed") {
      console.error(row.name, row.error ?? "");
      process.exitCode = 1;
    }
    delete row.error; // Never embed logs, local paths or project data in the report.
  }
  console.log(suite, rows.filter((r) => r.status === "passed").length, "/", rows.length);
  return rows;
}

export function saveReport(rows, selected, groups, programs) {
  const data = {
    rows,
    version: RELEASE,
    programs,
    time: new Date().toISOString(),
    groups,
    selected: [...selected],
  };
  const html = readFileSync(new URL("./report.html", import.meta.url), "utf8");
  mkdirSync("dist/tests", { recursive: true });
  writeFileSync(
    "dist/tests/index.html",
    html.replace("/*RESULTS*/", () => JSON.stringify(data).replaceAll("<", "\\u003c")),
  );
  console.log("测试报告 · dist/tests/index.html");
}
