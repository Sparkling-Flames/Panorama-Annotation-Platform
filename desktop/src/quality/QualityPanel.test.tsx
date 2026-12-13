import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { row } from "../../tests/rows.ts";
import { mockViewport } from "../../tests/viewport.ts";
import { compare, type Filter } from "../consensus/index.ts";
import { labels } from "../editor/shared.tsx";
import { rows } from "../project/rows.ts";
import type { Project } from "../project/model.ts";
import { qualityStep, qualityExport } from "./scan.ts";
import { QualityPanel } from "./QualityPanel.tsx";

mockViewport(900);

test("RV9–10 从按人复核追到本份首稿，与排除自己的三人环对照，返回保留筛选", async () => {
  const answers = ["A", "B", "C", "D"].map((s) => row(s));
  const project: Project = {
    id: "project",
    name: "Trial",
    assets: [{ ...answers[0].task.media, name: "A.jpg" }],
    received: answers.flatMap((r) => r.receipts),
    packages: answers.map((r) => r.manifest),
    reported: {},
    choices: [],
    disabled: [],
  };
  const list = rows(project);
  const inspect = vi.fn();
  const request = vi.fn(async (action: string, data: { taskId: string; filter: Filter }) => ({
    ok: true,
    value:
      action === "qualityStep" ? qualityStep(project) : compare(list, data.taskId, data.filter),
  }));
  vi.stubGlobal("pano", { request });
  try {
    render(
      <QualityPanel
        project={project}
        rows={list}
        inspect={inspect}
        study={vi.fn()}
        download={vi.fn()}
        t={labels("zh")}
        lang="zh"
      />,
    );
    const click = async (name: string) =>
      fireEvent.click(await screen.findByRole("button", { name }));
    await click("按人员");
    await click("查看 A 的任务");
    await click("对照 A 的首稿");
    await screen.findByText("3 人纳入");
    const status = () => screen.getByRole("button", { name: "查看标注 A" }).textContent;
    expect(status()).toContain("已排除本人");
    expect(request).toHaveBeenCalledWith("compare", {
      taskId: "room",
      filter: { assignmentIds: ["B-room", "C-room", "D-room"] },
    });
    await click("排除本人");
    await screen.findByText("4 人纳入");
    expect(status()).toContain("纳入");
    await click("查看原答");
    expect(inspect).toHaveBeenCalledWith(list[0], "r-A-room");
    await click("关闭");
    expect(screen.getByRole("button", { name: "清除人员筛选" })).toBeTruthy();
    expect(qualityExport(project).groups[0].people).toHaveLength(4);
    const revised = { ...project, disabled: ["A-room"] };
    qualityStep(revised);
    expect(qualityExport(revised).groups[0].people).toHaveLength(3);
  } finally {
    vi.unstubAllGlobals();
  }
});
