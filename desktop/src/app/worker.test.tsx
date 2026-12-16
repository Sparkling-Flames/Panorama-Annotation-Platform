import { act, fireEvent, screen } from "@testing-library/react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { row } from "../../tests/rows.ts";
import { mockViewport } from "../../tests/viewport.ts";
import { consent, createWork, current, saveDraft, skip } from "../core/work.ts";

vi.mock("react-dom/client", { spy: true });
mockViewport();

test("WR1–3 副本保留暂跳或未写入的点对，重试成功才更新任务及导出列表", async () => {
  let work = consent(createWork(row("A").manifest));
  const copies: (typeof work)[] = [];
  let failed = true;
  vi.stubGlobal("pano", {
    dirty: vi.fn(),
    async request(action: string, data?: unknown) {
      if (action === "list") return { ok: true, value: { items: [], folder: "" } };
      if (action === "skip") work = skip(work);
      if (action === "open" || action === "skip") return { ok: true, value: work };
      if (action === "backup") {
        copies.push(data ? saveDraft(work, work.selected, data) : work);
        return { ok: true, value: "copy.panobackup" };
      }
      if (action === "save") {
        if (failed) return { ok: false, error: "disk full" };
        work = saveDraft(work, work.selected, data);
      }
      return { ok: true };
    },
  });
  const host = document.body.appendChild(document.createElement("div"));
  host.id = "root";
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const task = () => screen.getByRole("button", { name: /room/ }).textContent;
  try {
    await act(async () => {
      await import("./worker.tsx");
    });
    click("打开任务包");
    fireEvent.click(await screen.findByRole("button", { name: "暂跳" }));
    await screen.findByRole("dialog", { name: "任务列表" });
    expect(task()).toContain("暂跳");
    click("关闭");
    click("任务包选项");
    click("另存恢复副本");
    await screen.findByText(/恢复副本已保存/);
    expect(current(copies[0]).skipped).toBe(true);
    const canvas = screen.getByTestId("panorama");
    fireEvent.load(canvas.querySelector("image")!);
    for (const clientY of [100, 300]) {
      const point = { pointerId: 1, button: 0, clientX: 200, clientY };
      fireEvent.pointerDown(canvas, point);
      fireEvent.pointerUp(canvas, point);
    }
    await screen.findByText("保存失败");
    click("另存恢复副本");
    await screen.findByText(/恢复副本已保存/);
    expect(current(copies[1]).draft!.drawing.ring.pairs).toHaveLength(1);
    expect(current(copies[1]).skipped).toBe(false);
    click("任务列表");
    expect(task()).toContain("暂跳");
    click("关闭");
    const retry = await screen.findByRole("button", { name: "重试" });
    failed = false;
    fireEvent.click(retry);
    await screen.findByText("本机已保存");
    expect(current(work).draft!.drawing.ring.pairs).toHaveLength(1);
    expect(current(work).skipped).toBe(false);
    expect(screen.getByTestId("panorama")).toBe(canvas);
    for (const name of ["任务列表", "导出结果"]) {
      click(name);
      expect(task()).toContain("草稿");
      click("关闭");
    }
  } finally {
    act(() => vi.mocked(createRoot).mock.results[0]?.value.unmount());
    host.remove();
  }
});
