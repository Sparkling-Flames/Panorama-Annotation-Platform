import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { imageProject, row } from "../../tests/rows.ts";
import { mockViewport } from "../../tests/viewport.ts";
import { compare } from "../consensus/index.ts";
import { labels } from "../editor/shared.tsx";
import type { ReviewPlan } from "../project/model.ts";
import { Study } from "./Study.tsx";

mockViewport();
afterEach(cleanup);

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

async function study(first = row("A")) {
  const rows = [first, row("B"), row("C")];
  const project = imageProject(rows);
  const save = vi.fn<(plan: ReviewPlan) => void>();
  vi.stubGlobal("pano", {
    dirty: vi.fn(),
    request: async (_: string, { taskId, filter }: Pick<ReviewPlan, "taskId" | "filter">) => ({
      ok: true,
      value: compare(rows, taskId, filter),
    }),
  });
  render(
    <Study
      project={project}
      rows={rows}
      lang="zh"
      t={labels("zh")}
      save={save}
      download={vi.fn()}
      open={vi.fn()}
      exit={vi.fn()}
    />,
  );
  await screen.findByText("算法候选");
  return save;
}

test("RV11 删除恢复角后不提交其来源，继续编辑并撤销时同步恢复来源", async () => {
  const save = await study(row("A", [0, 0.125, 0.25, 0.5, 0.75]));
  const label = "恢复落选角（可选）";
  const choice = () => screen.getByLabelText<HTMLSelectElement>(label).value;
  click("采纳共识");
  change("复核人代号", "R");
  change("复核依据", "核对短墙");
  change(label, "0");
  click("编辑参考副本");
  click("选择第 2 个角");
  click("删除转角");
  click("使用此轮廓");
  click("保存为专家定稿");
  expect(save.mock.lastCall![0].reference?.pairs).toHaveLength(4);
  expect(save.mock.lastCall![0].restored).toBeUndefined();
  expect(choice()).toBe("");
  click("已编辑副本 · 继续修改");
  click("撤销");
  click("使用此轮廓");
  click("保存为专家定稿");
  expect(save.mock.lastCall![0].reference?.pairs).toHaveLength(5);
  expect(save.mock.lastCall![0].restored).toEqual({ recordId: "r-A-room", pairId: "p1" });
  expect(choice()).toBe("0");
  click("放弃副本修改，恢复来源");
  expect(choice()).toBe("");
  change(label, "0");
  change("参考轮廓", "r-B-room");
  click("保存为专家定稿");
  expect(save.mock.lastCall![0].restored).toBeUndefined();
  expect(save.mock.lastCall![0].basis).toBe("r-B-room");
});

test("RV11 采纳个人稿按所见分组核对角组，原始算法轮廓保留对照", async () => {
  await study();
  change("调整对应 A", "split");
  fireEvent.click(screen.getByTitle("A · r-A-room"));
  click("采纳个人稿");
  const counts = () => screen.getByText(/原首稿含落选角组/).textContent;
  expect(counts()).toContain("调整后分组 · 原首稿含落选角组 1 (C5)，未匹配入选角组 1 (C1)");
  expect(screen.getByText(/蓝色 · 原始算法共识/)).toBeTruthy();
  click("取消");
  click("原始分组");
  click("采纳个人稿");
  expect(counts()).toContain("原始分组 · 原首稿含落选角组 0，未匹配入选角组 0");
});
