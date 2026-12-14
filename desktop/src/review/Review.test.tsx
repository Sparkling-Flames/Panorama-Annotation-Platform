import { expect, test, vi } from "vitest";
import { mockViewport } from "../../tests/viewport.ts";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { CLOCK, INTERACTION, RELEASE } from "../contracts.ts";
import type { Job, Manifest, Receipt, Revision } from "../contracts.ts";
import { fit, ENGINE_VERSION, updateBaselines } from "../geometry/index.ts";
import type { Drawing, Ring } from "../model.ts";
import { accept, commit, discard, recordPreview } from "../core/history.ts";
import { reposition } from "../editor/editing.ts";
import type { Row } from "../project/index.ts";
import { Review } from "./Review.tsx";

const job: Job = {
  id: "assignment-1",
  taskId: "task-1",
  purpose: "formal",
  assist: true,
  target: "厨房",
  instruction: "独立作答",
  media: {
    id: "asset-1",
    file: "media/asset-1.jpg",
    mime: "image/jpeg",
    width: 1600,
    height: 800,
    bytes: 12345,
  },
};
const manifest: Manifest = {
  projectId: "project",
  batchId: "batch",
  packageId: "pack",
  participantId: "W021",
  format: "panotask",
  version: 1,
  requires: ["single-room", "manhattan"],
  tasks: [job],
  notice: { version: "v1", text: "任务告知" },
};
const at = "2026-12-10T08:00:00.000Z";
const ring: Ring = {
  id: "room",
  closed: true,
  pairs: [0.123, 0.381, 0.623, 0.87].map((u, i) => ({
    id: "p" + i,
    top: { id: "t" + i, u, v: 0.26, source: "click", original: { u, v: 0.26 } },
    bottom: {
      id: "b" + i,
      u: u + 0.002,
      v: 0.76,
      source: "click",
      original: { u: u + 0.002, v: 0.76 },
    },
  })),
};

function rowForReview(): Row {
  const initial: Revision = {
    id: "rev-1",
    assignmentId: job.id,
    parentId: null,
    program: RELEASE,
    interaction: INTERACTION,
    createdAt: at,
    effort: { rule: CLOCK, sessions: [] },
    outcome: "partial",
    actual: "unclear",
    note: "门口遮挡",
    previews: [],
    ring: { ...ring, pairs: ring.pairs.slice(0, 2), closed: false },
  };
  const current: Drawing = { ring, past: [], future: [], previews: [], sequence: 4 };
  const result = fit(ring);
  if (!result.ok) throw Error("unexpected fit failure");
  const first = recordPreview(current, {}, result, ENGINE_VERSION, true);
  const next = recordPreview(discard(first, "dismissed"), {}, result, ENGINE_VERSION, true);
  const adopted = accept(next, next.previews[1].id, true);
  const moved = reposition(adopted.ring, "p0", "top", { u: 0.122, v: 0.21 });
  const final = commit(adopted, updateBaselines(adopted.ring, moved));
  const edited: Revision = {
    ...initial,
    id: "rev-2",
    parentId: initial.id,
    ring: final.ring,
    previews: final.previews,
    outcome: "complete",
    actual: "specified",
    note: "",
    effort: { rule: CLOCK, sessions: [{ activeMs: 67000, interrupted: true, anomaly: false }] },
  };
  const receipt = (revision: Revision, recordId: string): Receipt => ({
    revision,
    recordId,
    receivedAt: at,
    consent: { version: "v1", at },
  });
  const selected = receipt(edited, "record-edited");
  return {
    manifest,
    task: job,
    selected,
    status: "received",
    receipts: [selected, receipt(initial, "record-first")],
  };
}

function open(row: Row, lang: "en" | "zh" = "zh") {
  const actions = { onBack: vi.fn(), onResolve: vi.fn(), onFeedback: vi.fn() };
  render(<Review row={row} lang={lang} assetName="住宅_001.jpg" {...actions} />);
  return actions;
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const choose = (name: string, value: string) =>
  fireEvent.change(screen.getByRole("combobox", { name }), { target: { value } });
const point = (overlay = false) =>
  screen
    .getByTestId("panorama")
    .querySelector(`.${overlay ? "pe-overlay" : "pe-drawing"} [data-pair="p0"][data-part="top"]`)
    ?.getAttribute("transform");

mockViewport();

test("RV1/MA4: current answer, clicks and actual shown suggestions are distinct read-only layers", () => {
  const row = rowForReview();
  const original = structuredClone(row);
  const { onFeedback, onBack } = open(row);
  expect(screen.getByText("W021")).toBeTruthy();
  expect(screen.getByText("住宅_001.jpg")).toBeTruthy();
  expect(screen.getByTestId("panorama").querySelector("image")?.getAttribute("href")).toBe(
    "pano://studio/media/asset-1",
  );
  expect(screen.queryByRole("button", { name: "连续添加" })).toBeNull();
  expect(screen.queryByRole("button", { name: "采用建议" })).toBeNull();
  const final = point();
  choose("对照图层", "clicks");
  const raw = point(true);
  expect(raw).toBeTruthy();
  expect(raw).not.toBe(final);
  expect(screen.getByTestId("panorama").querySelector(".pe-overlay [data-part='wall']")).toBeNull();
  click("规整前");
  expect(point()).toBe(raw);
  click("规整建议");
  expect(point()).not.toBe(raw);
  expect(point()).not.toBe(final);
  expect(screen.getByRole("option", { name: /1.*放弃/ })).toBeTruthy();
  choose("规整记录", row.selected!.revision.previews[1].id);
  expect(
    (screen.getByRole("combobox", { name: "规整记录" }) as HTMLSelectElement).selectedOptions[0]
      .textContent,
  ).toContain("采用");
  click("定稿");
  expect(point()).toBe(final);
  click("选择第 1 个角");
  click("上点");
  expect(screen.getByText(/手动调整/)).toBeTruthy();
  click("退回修订");
  expect(screen.getByRole("dialog").textContent).toContain("W021 · 自主修订 · record-edited");
  fireEvent.change(screen.getByLabelText("返工说明"), { target: { value: "请核对门口" } });
  click("生成返工包");
  expect(onFeedback).toHaveBeenCalledWith("record-edited", "请核对门口");
  click("取消");
  click("返回项目");
  expect(onBack).toHaveBeenCalledOnce();
  expect(row).toEqual(original);
});

test("MA4 blocked requests are visible without a fabricated preview", () => {
  const row = rowForReview();
  row.receipts[1].revision.blockedFits = 2;
  open(row);
  choose("答卷版本", "record-first");
  expect(screen.getByText(/未生成建议 2 次/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "规整建议" })).toBeNull();
  click("答卷详情");
  click("规整过程");
  expect(screen.getByRole("dialog").textContent).toContain("未生成建议 2 次");
});

test("RV1/WR6: audit details retain raw and final coordinates, timing anomalies and version identity", () => {
  open(rowForReview());
  click("答卷详情");
  const details = within(screen.getByRole("dialog"));
  expect(details.getByText("assignment-1")).toBeTruthy();
  expect(details.getByText("record-edited")).toBeTruthy();
  expect(details.getByText(/中断/)).toBeTruthy();
  click("端点坐标");
  expect(details.getByText(/0\.122000.*0\.210000/)).toBeTruthy();
  expect(details.getAllByText(/0\.123000.*0\.260000/).length).toBeGreaterThan(0);
  expect(details.getByText("手动调整")).toBeTruthy();
  click("规整过程");
  expect(details.getByText(/已放弃/)).toBeTruthy();
  expect(details.getByText(/已采用/)).toBeTruthy();
  click("关闭");
  choose("答卷版本", "record-first");
  expect(screen.getByText(/目标不明/)).toBeTruthy();
  expect(screen.getByText(/未展示建议/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "规整建议" })).toBeNull();
  expect(screen.getByTestId("plan").querySelector("polygon")).toBeNull();
  click("答卷详情");
  expect(within(screen.getByRole("dialog")).getByText("门口遮挡")).toBeTruthy();
});

test("WR4: a conflict never sends a record as feedback or resolves before explicit selection", () => {
  const row = rowForReview();
  row.status = "conflict";
  row.selected = undefined;
  row.reason = "同一版本标识对应不同内容 / Revision ID collision";
  row.receipts[0].revision.id = row.receipts[1].revision.id;
  row.receipts[0].revision.parentId = null;
  const { onResolve, onFeedback } = open(row);
  expect(screen.queryByRole("button", { name: "退回修订" })).toBeNull();
  choose("答卷版本", "record-first");
  expect(onResolve).not.toHaveBeenCalled();
  click("选用此稿");
  expect(screen.getByRole("dialog").textContent).toContain("W021 · 首答 · record-first");
  expect(onResolve).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("选用理由"), { target: { value: "保留门口短墙" } });
  click("确认选用");
  expect(onResolve).toHaveBeenCalledWith("record-first", "保留门口短墙", expect.any(Function));
  expect(onFeedback).not.toHaveBeenCalled();
});

test("WR5: English review shows the actual feedback source even when the first response is incomplete", () => {
  const row = rowForReview();
  row.task = {
    ...job,
    source: {
      assignmentId: "source-a",
      recordId: "source-r",
      revisionId: "source-v",
      ring,
      feedback: "Please check corner 1.",
    },
  };
  row.receipts = row.receipts.slice(1);
  row.selected = row.receipts[0];
  row.selected.feedbackOpenedAt = at;
  open(row, "en");
  choose("Overlay layer", "source");
  expect(screen.getByTestId("plan").querySelector(".pe-plan-ghost polygon")).toBeTruthy();
  expect(screen.getByTestId("plan").querySelector(".pe-plan-primary polygon")).toBeNull();
  click("Response details");
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("Please check corner 1.")).toBeTruthy();
  expect(dialog.getByText("source-r")).toBeTruthy();
});

test("RV1/MA2 direction checks use the recorded local proposal, even when dismissed and later edited", () => {
  const row = rowForReview();
  const options = { edges: ["p3", "p0"], axis: "p2" };
  const result = fit(ring, options);
  if (!result.ok) throw Error("unexpected local fit failure");
  const first = recordPreview(
    { ring, past: [], future: [], previews: [], sequence: 3 },
    options,
    result,
    ENGINE_VERSION,
    true,
  );
  row.selected!.revision.previews[0] = discard(first, "dismissed").previews[0];
  const original = structuredClone(row);
  open(row, "en");
  click("Proposal");
  expect(screen.getByText(/Range.*2 walls/)).toBeTruthy();
  const ghostPoints = () => screen.getByTestId("plan").querySelectorAll(".pe-plan-ghost .pe-end");
  expect(ghostPoints()).toHaveLength(2);
  const wall = screen.getByRole("button", { name: "Locate wall 1–2" });
  expect(wall.textContent).toMatch(/Fitted.*1\.98°.*0\.00°/);
  fireEvent.click(wall);
  expect(screen.getByTestId("plan").querySelector(".pe-axes")).toBeTruthy();
  expect(
    screen.getByTestId("panorama").querySelector('.pe-drawing .pe-picked[data-pair="p0"]'),
  ).toBeTruthy();
  click("Before");
  expect(ghostPoints()).toHaveLength(2);
  choose("Overlay layer", "clicks");
  expect(ghostPoints()).toHaveLength(4);
  expect(screen.getByRole("button", { name: "Locate wall 1–2" }).textContent).toBe(
    wall.textContent,
  );
  expect(screen.queryByRole("button", { name: "Apply fit" })).toBeNull();
  click("Final");
  expect(screen.queryByRole("button", { name: "Locate wall 1–2" })).toBeNull();
  expect(row).toEqual(original);
});

test("RV1/DR3 review identifies the assigned space and its own closure independently of wall locks", () => {
  const row = rowForReview();
  row.task = {
    ...job,
    space: {
      kind: "doorway",
      groupId: "shared-door",
      key: "A",
      label: "南侧厨房",
      anchor: { u: 0.25, v: 0.6 },
    },
  };
  const draft = row.selected!.revision;
  draft.previews = [];
  draft.ring = {
    ...ring,
    closure: { groupId: "shared-door", from: "p1", to: "p2", evidence: "inferred" },
  };
  open(row);
  const header = document.querySelector(".rv-top")!;
  expect(header.textContent).toContain("A · 南侧厨房");
  expect(header.textContent).toMatch(/虚拟封口 2–3.*推测/);
  click("答卷详情");
  const dialog = screen.getByRole("dialog");
  expect(dialog.textContent).toContain("shared-door");
  expect(dialog.textContent).toContain("0.250000, 0.600000");
  expect(dialog.textContent).toMatch(/虚拟封口.*2–3.*推测/);
});

test("RV5 从多人复核进入原答，只读回看固定记录，避免改变比较分母", () => {
  const row = rowForReview();
  const props = {
    lang: "zh" as const,
    assetName: "room",
    onBack: vi.fn(),
    onResolve: vi.fn(),
    onFeedback: vi.fn(),
    openedFrom: "study" as const,
    initialRecordId: "record-first",
  };
  const ui = render(<Review {...props} row={row} />);
  expect(screen.getByRole("button", { name: "返回多人复核" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "退回修订" })).toBeNull();
  ui.rerender(<Review {...props} row={{ ...row, status: "conflict" }} />);
  expect(screen.queryByRole("button", { name: "选用此稿" })).toBeNull();
});
