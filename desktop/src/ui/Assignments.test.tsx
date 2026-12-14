import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { row } from "../../tests/rows.ts";
import { rows } from "../project/rows.ts";
import { Assignments, emptyFilters } from "./Assignments.tsx";

test("EX5 有回件筛选含冲突、不含停用，不能标成尚未复核", () => {
  const team = ["A", "B", "C"].map((person) => row(person));
  const fork = structuredClone(team[1].receipts[0]);
  fork.recordId = "other-record";
  fork.revision.id = "other-first";
  const project = {
    id: "project",
    name: "test",
    assets: [{ ...team[0].task.media, name: "大厅.jpg" }],
    packages: team.map((r) => r.manifest),
    received: [...team.flatMap((r) => r.receipts), fork],
    reported: {},
    choices: [],
    disabled: [team[2].task.id],
  };
  render(
    <Assignments
      project={project}
      rows={rows(project)}
      t={(zh) => zh}
      filters={{ ...emptyFilters, status: "review" }}
      onFilter={vi.fn()}
      review={vi.fn()}
      resend={vi.fn()}
      toggle={vi.fn()}
    />,
  );
  expect(screen.getAllByRole("button", { name: "查看答卷" })).toHaveLength(2);
  expect(screen.getByRole("option", { name: "有回件，可查看" })).toBeTruthy();
  expect(screen.getByText("有回件，可查看 2")).toBeTruthy();
  expect(screen.queryByText(/待复核/)).toBeNull();
});
