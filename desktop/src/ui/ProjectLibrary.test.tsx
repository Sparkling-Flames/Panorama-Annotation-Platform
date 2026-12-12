import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { row } from "../../tests/rows.ts";
import { mockViewport } from "../../tests/viewport.ts";
import { compare } from "../consensus/index.ts";
import { labels } from "../editor/shared.tsx";
import { ProjectLibrary } from "./ProjectLibrary.tsx";

mockViewport(720);

test("RV6 personal and GT overlays stay separate from votes and clear on the next image", async () => {
  const rows = ["A", "B", "C", "D"].map((id) => row(id));
  rows[3].status = "disabled";
  rows.unshift(row("E", undefined, "trial"));
  rows[0].manifest.notice.version = "LOCAL-REPLAY-NO-HUMAN-CONSENT-IMPORT-TIME-ONLY";
  rows[0].receipts[0].revision.program = "历史转换-v2.1-semi";
  const { media } = rows[0].task;
  const request = vi.fn(async (_: string, { taskId }: { taskId: string }) => ({
    ok: true,
    value: compare(rows, taskId),
  }));
  vi.stubGlobal("pano", { request });
  try {
    const { container } = render(
      <ProjectLibrary
        t={labels("zh")}
        lang="zh"
        rows={rows}
        assets={[
          { ...media, name: "a.jpg" },
          { ...media, id: "second", name: "b.jpg" },
        ]}
        groundTruth={{
          image: {
            source: "original",
            corners: [
              [0, 0.2, 0, 0.8],
              [0.3, 0.2, 0.3, 0.8],
              [0.7, 0.2, 0.7, 0.8],
            ],
          },
        }}
        selected={[]}
        change={vi.fn()}
        add={vi.fn()}
        issue={vi.fn()}
        addGT={vi.fn()}
        study={vi.fn()}
      />,
    );
    const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    click("按图对照 a.jpg");
    expect((screen.getByLabelText("共识任务") as HTMLSelectElement).value).toBe("room");
    await screen.findByText("3 人纳入");
    const method = screen.getByLabelText("筛选个人标注方式");
    fireEvent.change(method, { target: { value: "model" } });
    expect(screen.queryByText("A")).toBeNull();
    expect(screen.getByText("E")).toBeTruthy();
    expect(screen.getByText("3 人纳入")).toBeTruthy();
    fireEvent.change(method, { target: { value: "" } });
    click("查看标注 D");
    const layers = () =>
      Array.from(container.querySelectorAll(".em-lines path[data-layer]"), (el) =>
        el.getAttribute("data-layer"),
      ).sort();
    expect(layers()).toEqual(["consensus", "gt", "person"]);
    // SVG use instances at the seam only inherit classes inside the referenced subtree.
    expect(container.querySelector(".em-lines[id] path[data-layer]")).toBeTruthy();
    click("原始 GT");
    expect(layers()).toEqual(["consensus", "person"]);
    click("下一张");
    expect(layers()).toEqual([]);
    expect(screen.getByText("暂无回件")).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
