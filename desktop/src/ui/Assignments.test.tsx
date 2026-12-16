import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { imageProject, row } from "../../tests/rows.ts";
import { decide } from "../project/decisions.ts";
import { progressCSV } from "../project/exports.ts";
import { rows } from "../project/rows.ts";
import { Assignments, emptyFilters } from "./Assignments.tsx";

test("EX5 有回件筛选含冲突、不含停用，不能标成尚未复核", () => {
  const team = ["A", "B", "C"].map((person) => row(person));
  const fork = structuredClone(team[1].receipts[0]);
  fork.recordId = "other-record";
  fork.revision.id = "other-first";
  const project = imageProject(team);
  project.received.push(fork);
  project.disabled.push(team[2].task.id);
  const first = project.received[0];
  const later = structuredClone(first);
  later.recordId = "later";
  later.revision.parentId = first.revision.id;
  later.revision.id = "second";
  later.revision.outcome = "unable";
  later.revision.report = { kind: "oos", reason: "evidence" };
  project.received.push(later);
  const open = vi.fn();
  const table = (status: string) => (
    <Assignments
      project={project}
      rows={rows(project)}
      t={(zh) => zh}
      filters={{ ...emptyFilters, status }}
      onFilter={vi.fn()}
      review={open}
      resend={vi.fn()}
      toggle={vi.fn()}
    />
  );
  const ui = render(table("review"));
  expect(screen.getAllByRole("button", { name: "查看答卷" })).toHaveLength(2);
  expect(screen.getByRole("option", { name: "有回件，可查看" })).toBeTruthy();
  expect(screen.getByText("有回件，可查看 2")).toBeTruthy();
  expect(screen.getByText("待复核首稿 1")).toBeTruthy();
  expect(screen.queryByText("待复核首稿 2")).toBeNull();
  ui.rerender(table("unreviewed"));
  fireEvent.click(screen.getByRole("button", { name: "查看答卷" }));
  expect(open).toHaveBeenCalledWith(team[0].task.id, first.recordId);
  expect(progressCSV(project).split("\r\n")[1]).toContain('"' + first.recordId + '"');
});

test("EX5 进度导出仅移除专家定稿实际纳入的首稿", () => {
  const team = ["A", "B", "C", "D"].map((person) => row(person));
  const ready = imageProject(team);
  const review = decide(ready, {
    taskId: "room",
    filter: { assignmentIds: team.slice(0, 3).map((r) => r.task.id) },
    adjustments: [],
    inspected: [],
    reviewer: "R",
    reason: "已核实",
    basis: "r-A-room",
    reference: team[0].selected!.revision.ring,
    finalize: true,
  });
  const flags = () =>
    progressCSV(ready)
      .trim()
      .split("\r\n")
      .slice(1)
      .map((line) => line.split(",").at(-1));
  expect(flags()).toEqual(['"yes"', '"yes"', '"yes"', '"yes"']);
  ready.reviews = [review];
  expect(flags()).toEqual(['"no"', '"no"', '"no"', '"yes"']);
});
