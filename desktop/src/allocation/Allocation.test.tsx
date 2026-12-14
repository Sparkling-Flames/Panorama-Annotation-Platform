import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Asset, IssuePlan, Receipt } from "../contracts.ts";
import type { Project } from "../project/model.ts";
import { CLOCK, INTERACTION, RELEASE } from "../contracts.ts";
import { issue } from "../project/issue.ts";
import { rows } from "../project/rows.ts";
import { validateManifest } from "../validation/index.ts";
import { Allocation } from "./Allocation.tsx";

afterEach(cleanup);
function asset(id: string, name: string): Asset {
  return {
    id,
    name,
    file: "media/" + id + ".jpg",
    mime: "image/jpeg",
    width: 1024,
    height: 512,
    bytes: 1024 * 1024,
  };
}
const a = asset("one", "大厅.jpg");
const b = asset("two", "走廊.jpg");
const project: Project = {
  id: "project",
  name: "内部项目名",
  assets: [a, b],
  packages: [],
  received: [],
  reported: {},
  disabled: [],
  choices: [],
};

function start(p = project, initialIds: string[] = [], lang: "zh" | "en" = "zh") {
  const onSubmit = vi.fn<(plan: IssuePlan) => void>();
  const props = { project: p, history: rows(p), initialIds, lang, onSubmit, onClose: vi.fn() };
  const { rerender } = render(<Allocation {...props} />);
  return { onSubmit, switchLang: () => rerender(<Allocation {...props} lang="en" />) };
}
function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
function button(name: string) {
  return screen.getByRole("button", { name }) as HTMLButtonElement;
}
function generate() {
  return button("生成个人任务包");
}

test("EX2–3 单图只填代号即可生成空白可选辅助任务，不带本地文件名和内部项目名", () => {
  const p = { ...project, assets: [a] };
  const { onSubmit } = start(p);
  expect(generate().disabled).toBe(true);
  fill("参与者代号", "A01");
  fireEvent.click(generate());
  expect(onSubmit).toHaveBeenCalledTimes(1);
  const plan = onSubmit.mock.calls[0][0];
  expect(plan.allocations).toEqual([{ participantId: "A01", assetIds: ["one"] }]);
  expect(plan.assist).toBe(true);
  const [manifest] = issue(p, plan);
  expect(validateManifest(manifest)).toEqual(manifest);
  expect(manifest.notice.text).toContain(".panoresult");
  expect(JSON.stringify(manifest)).not.toContain(a.name);
  expect(JSON.stringify(manifest)).not.toContain(p.name);
});

test("EX2 每人分配和顺序互相独立，代号重复不增加每图人数", () => {
  const { onSubmit } = start(project, [a.id, b.id, a.id]);
  fill("参与者代号", "甲，乙\n甲");
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 走廊.jpg" }));
  expect(screen.getByLabelText("大厅.jpg 分配人数").textContent).toContain("2 人");
  expect(screen.getByLabelText("走廊.jpg 分配人数").textContent).toContain("1 人");
  expect(button("编辑 甲").textContent).toContain("1 张");
  expect(button("编辑 乙").textContent).toContain("2 张");
  expect(button("编辑 乙").textContent).toContain("2.0 MiB");
  fireEvent.click(button("编辑 乙"));
  fireEvent.click(button("上移 走廊.jpg"));
  fill("目标空间", "客厅");
  fill("标注说明", "保留凹口");
  fireEvent.click(screen.getByRole("radio", { name: "纯手工" }));
  fireEvent.click(screen.getByRole("radio", { name: "正式" }));
  fireEvent.click(generate());
  expect(onSubmit.mock.calls[0][0]).toMatchObject({
    assist: false,
    purpose: "formal",
    target: "客厅",
    instruction: "保留凹口",
    allocations: [
      { participantId: "甲", assetIds: ["one"] },
      { participantId: "乙", assetIds: ["two", "one"] },
    ],
  });
  expect(issue(project, onSubmit.mock.calls[0][0])[0].tasks[0].assist).toBe(false);
});

test("EX2 同图已发任务给出重发提示，换条件仍标为接触未知，明确确认后才继续", () => {
  const p = { ...project, assets: [a] };
  const first = start(p);
  fill("参与者代号", "甲");
  fireEvent.click(generate());
  const packages = issue(p, first.onSubmit.mock.calls[0][0]);
  cleanup();
  const { onSubmit } = start({ ...p, packages });
  fill("参与者代号", "甲");
  expect(generate().disabled).toBe(true);
  expect(screen.getByText(/重发原包/)).toBeTruthy();
  fireEvent.click(screen.getByRole("radio", { name: "纯手工" }));
  expect(screen.getByText(/接触未知/)).toBeTruthy();
  expect(generate().disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "仍给这些人分配同图" }));
  fireEvent.click(generate());
  expect(onSubmit).toHaveBeenCalledOnce();
});

test("EX2 已回传包里的待办项不能算作已查看，已选人员未分图时无法制包", () => {
  const packages = issue(project, {
    target: "厨房",
    purpose: "trial",
    instruction: "",
    assist: false,
    notice: "说明",
    allocations: [{ participantId: "甲", assetIds: [a.id, b.id] }],
  });
  const original = packages[0].tasks[1];
  const { onSubmit } = start({ ...project, packages, reported: { [original.id]: "pending" } }, [
    b.id,
  ]);
  fill("参与者代号", "甲,乙");
  expect(screen.getByText(/接触未知/)).toBeTruthy();
  fireEvent.click(button("编辑 乙"));
  fireEvent.click(button("清空"));
  expect(generate().disabled).toBe(true);
  expect(screen.getByRole("alert").textContent).toContain("乙 还没有图片");
  fireEvent.click(button("全选"));
  fireEvent.click(screen.getByRole("checkbox", { name: "仍给这些人分配同图" }));
  fireEvent.click(generate());
  expect(onSubmit.mock.calls[0][0].allocations[1].assetIds).toEqual(["one", "two"]);
});

test("EX2/RV2 已有草稿是接触证据，暂跳仍是未知", () => {
  const packages = issue(project, {
    target: "厨房",
    purpose: "trial",
    instruction: "",
    assist: false,
    notice: "说明",
    allocations: [{ participantId: "甲", assetIds: [a.id, b.id] }],
  });
  const [draft, skipped] = packages[0].tasks;
  const { switchLang } = start({
    ...project,
    packages,
    reported: { [draft.id]: "draft", [skipped.id]: "skipped" },
  });
  fill("参与者代号", "甲");
  expect(screen.getByText(/已报告草稿/)).toBeTruthy();
  expect(screen.getAllByText(/接触未知/)).toHaveLength(1);
  switchLang();
  expect(screen.getByText(/Draft reported/)).toBeTruthy();
  expect(screen.getAllByText(/exposure unknown/)).toHaveLength(1);
});

test("EX2/RV2 同次发放的另一侧已有草稿，不能说这张图的接触情况未知", () => {
  const packages = issue(project, {
    target: "分别闭合",
    purpose: "trial",
    instruction: "",
    assist: false,
    notice: "说明",
    allocations: [{ participantId: "甲", assetIds: [a.id] }],
    spaces: {
      kind: "doorway",
      targets: [
        { label: "甲侧", anchor: { u: 0.2, v: 0.5 } },
        { label: "乙侧", anchor: { u: 0.7, v: 0.5 } },
      ],
    },
  });
  const [first, second] = packages[0].tasks;
  start({ ...project, packages, reported: { [first.id]: "draft", [second.id]: "pending" } });
  fill("参与者代号", "甲");
  expect(screen.queryByText(/接触未知/)).toBeNull();
  expect(screen.getByText(/同组其他空间已有接触记录/)).toBeTruthy();
});

test("EX1–2 跨批次列出已回传和实际查看反馈，切换语言保留选中的题目和告知", () => {
  const packages = issue(project, {
    target: "厨房",
    purpose: "trial",
    instruction: "",
    assist: false,
    notice: "知情",
    allocations: [{ participantId: "Q", assetIds: [b.id] }],
  });
  const at = "2026-12-12T00:00:00.000Z";
  const task = packages[0].tasks[0];
  const source = {
    assignmentId: task.id,
    recordId: "rec",
    revisionId: "rev",
    ring: { id: "room", closed: false, pairs: [] },
    feedback: "核对墙角",
  };
  const next = {
    ...packages[0],
    packageId: "next",
    batchId: "review",
    requires: ["single-room", "feedback"],
    tasks: [{ ...task, id: "revision", taskId: "revision-task", source }],
  };
  const received: Receipt[] = [task, next.tasks[0]].map((j) => ({
    recordId: "rec" + j.id,
    receivedAt: at,
    consent: { version: packages[0].notice.version, at },
    feedbackOpenedAt: j.source ? at : undefined,
    revision: {
      assignmentId: j.id,
      id: "rev" + j.id,
      parentId: null,
      actual: "specified",
      outcome: "partial",
      note: "部分可见",
      createdAt: at,
      ring: source.ring,
      previews: [],
      program: RELEASE,
      interaction: INTERACTION,
      effort: { rule: CLOCK, sessions: [] },
    },
  }));
  const { onSubmit, switchLang } = start({ ...project, packages: [...packages, next], received }, [
    b.id,
  ]);
  fill("参与者代号", "Q");
  fill("任务告知", "测试告知");
  expect(screen.getAllByText(/已回传/)).toHaveLength(2);
  expect(screen.getByText(/已查看反馈/)).toBeTruthy();
  fill("参与者代号", "R");
  switchLang();
  fireEvent.click(button("Create task packages"));
  expect(onSubmit.mock.calls[0][0]).toMatchObject({
    notice: "测试告知",
    allocations: [{ participantId: "R", assetIds: ["two"] }],
  });
});

test("DR1–2 门洞定位保留原图坐标，换图不能沿用其他房间的锚点", () => {
  const { onSubmit } = start(project, [a.id]);
  fill("参与者代号", "甲, 乙");
  fireEvent.click(button("门洞分房"));
  expect(generate().disabled).toBe(true);
  const pano = screen.getByLabelText("在原图定位空间 A");
  vi.spyOn(pano, "getBoundingClientRect").mockReturnValue(new DOMRect(5, 10, 400, 200));
  fireEvent.click(pano, { clientX: 401, clientY: 110 });
  fireEvent.click(screen.getByLabelText("在原图定位空间 B"), { clientX: 105, clientY: 100 });
  fireEvent.click(generate());
  const plan = onSubmit.mock.calls[0][0];
  expect(plan.spaces?.targets.map((t) => t.anchor)).toEqual([
    { u: 0.99, v: 0.5 },
    { u: 0.25, v: 0.45 },
  ]);
  expect(issue(project, plan).map((m) => validateManifest(m).tasks.length)).toEqual([2, 2]);
  fill("空间原图", b.id);
  expect(generate().disabled).toBe(true);
});
