import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Draft, Work } from "../contracts.ts";
import { consent, createWork, current, finish, revise, saveDraft } from "../core/work.ts";
import { addPair, closeRing } from "../editor/editing.ts";
import { accept, discard, recordPreview } from "../core/history.ts";
import { ENGINE_VERSION, fit, updateBaselines } from "../geometry/index.ts";
import { FinishDialog, TaskList } from "./TaskDialogs.tsx";

afterEach(cleanup);
const t = (zh: string) => zh;
function start() {
  const id = crypto.randomUUID();
  return consent(
    createWork({
      format: "panotask",
      version: 1,
      requires: ["single-room", "manhattan"],
      notice: { version: "N1", text: "告知" },
      projectId: "prj",
      batchId: "b",
      packageId: "p",
      participantId: "甲",
      tasks: [
        {
          id: crypto.randomUUID(),
          taskId: crypto.randomUUID(),
          target: "起居室",
          instruction: "沿墙标注",
          assist: true,
          purpose: "trial",
          media: {
            id,
            file: "media/" + id + ".jpg",
            width: 1600,
            height: 800,
            mime: "image/jpeg",
            bytes: 32000,
          },
        },
      ],
    }),
  );
}
function completedDraft(work: Work): Draft {
  const draft = current(work).draft!;
  const empty = draft.drawing.ring;
  const ring = closeRing(
    [0.123, 0.381, 0.623, 0.87].reduce(
      (r, u) => addPair(r, { u, v: 0.26 }, { u: u + 0.002, v: 0.76 }),
      empty,
    ),
  );
  return {
    ...draft,
    actual: "specified",
    outcome: "complete",
    note: "",
    drawing: { ...draft.drawing, ring: updateBaselines(empty, ring), sequence: 5 },
  };
}
function review(draft: Draft, version: number) {
  return {
    t,
    lang: "zh" as const,
    target: "起居室",
    version,
    draft,
    update: vi.fn(),
    onClose: vi.fn(),
    finish: vi.fn(),
  };
}

test("MA4 定稿前必须先决定如何处理规整建议，返回时保留预览和原稿", () => {
  const draft = completedDraft(start());
  const fitResult = fit(draft.drawing.ring, {});
  if (!fitResult.ok) throw Error("测试轮廓必须能够生成建议");
  const drawing = recordPreview(draft.drawing, {}, fitResult, ENGINE_VERSION, true);
  const props = review({ ...draft, drawing }, 1);
  const ui = render(<FinishDialog {...props} />);
  expect(screen.queryByRole("button", { name: "确认定稿" })).toBeNull();
  expect(screen.getByText(/采用建议.*放弃/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "返回处理建议" }));
  expect(props.onClose).toHaveBeenCalledTimes(1);
  expect(props.finish).not.toHaveBeenCalled();
  expect(props.update).not.toHaveBeenCalled();
  expect(drawing.previews[0].actions).toEqual(["shown"]);
  expect(drawing.ring).toEqual(draft.drawing.ring);
  for (const resolved of [
    discard(drawing, "dismissed"),
    accept(drawing, drawing.previews[0].id, true),
  ]) {
    ui.rerender(<FinishDialog {...props} draft={{ ...draft, drawing: resolved }} />);
    fireEvent.click(screen.getByRole("button", { name: "确认定稿" }));
  }
  expect(props.finish).toHaveBeenCalledTimes(2);
});

test("WR2–3 检查时显示将定稿的目标、完成程度和版本，任务与导出列表仅标明实际可交回的定稿", () => {
  const first = start();
  const partial = finish(
    saveDraft(first, first.selected, {
      ...current(first).draft!,
      outcome: "partial",
      actual: "unclear",
      note: "看不清门槛",
    }),
  );
  const revision = revise(partial);
  const draft = completedDraft(revision);
  const ongoing = saveDraft(revision, revision.selected, draft);
  const props = { t, onClose: vi.fn(), save: vi.fn(), select: vi.fn(), work: ongoing };
  const ui = render(<FinishDialog {...review(draft, 2)} />);
  expect(screen.getByText("起居室")).toBeTruthy();
  expect(screen.getByText(/v2 · 完整 · 指定的空间/)).toBeTruthy();
  for (const exporting of [false, true]) {
    ui.rerender(<TaskList {...props} exporting={exporting} />);
    const row = screen.getByRole("button", { name: /起居室/ });
    expect(row.textContent).toContain("修订中");
    expect(row.textContent).toContain("v1 · 部分 · 目标不明确");
    expect(row.textContent).not.toContain("完整");
  }
  const second = finish(ongoing);
  ui.rerender(<TaskList {...props} exporting work={second} />);
  const finalized = screen.getByRole("button", { name: /起居室/ });
  expect(finalized.textContent).toContain("已定稿");
  expect(finalized.textContent).toContain("v2 · 完整 · 指定的空间");
  expect(finalized.textContent).not.toContain("修订中");
  const third = revise(second);
  const unable = saveDraft(third, third.selected, {
    ...current(third).draft!,
    outcome: "unable",
    actual: "unsuitable",
    note: "空间不适用",
  });
  ui.rerender(<TaskList {...props} exporting work={unable} />);
  const row = screen.getByRole("button", { name: /起居室/ });
  expect(row.textContent).toContain("修订中");
  expect(row.textContent).toContain("交回 v1 至 v2 · 完整 · 指定的空间");
  expect(row.textContent).not.toContain("无法绘制");
  ui.rerender(<FinishDialog {...review(current(unable).draft!, 3)} />);
  expect(screen.getByText(/v3 · 无法绘制 · 空间结构不适用/)).toBeTruthy();
});
