import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { mockViewport } from "../../tests/viewport.ts";
import type { Drawing, Ring } from "../model.ts";
import * as scene from "./scene.ts";
import { Panorama } from "./Panorama.tsx";
import { surfaces } from "./projections.ts";
import { FULL } from "./viewport.ts";
import { checkDrawing } from "../validation/drawing.ts";
import { addPair, closeRing } from "./editing.ts";
import { project, unproject, updateBaselines } from "../geometry/index.ts";
import { cornerAngle } from "../geometry/displacement.ts";

import { blank, room, measuredRoom, harness, button, click, pointer } from "../../tests/editor.tsx";

mockViewport();

function enterPixel(label: string, value: string) {
  const input = screen.getByLabelText(label);
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: "Enter" });
}
test("MA9 pixel entry uses original dimensions and respects the X lock", () => {
  const { last } = harness(room);
  click("选择第 1 个角");
  click("上点");
  click("锁定 X");
  enterPixel("原图 X", "128.5");
  enterPixel("原图 Y", "206");
  const p = last().ring.pairs[0];
  expect(p.top.u).toBe(128.5 / 1600);
  expect(p.bottom.u).toBe(p.top.u);
  expect(p.top.v).toBe(206 / 800);
  expect(p.top.original).toEqual(room.pairs[0].top.original);
  fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
  expect(last().ring.pairs[0].top.v).toBeCloseTo(205 / 800, 10);
  click("锁定 X");
});
test("MA9 invalid top input cannot silently adopt the previous height", () => {
  const { last } = harness(measuredRoom, true);
  click("整圈拉直预览");
  click("采用建议");
  click("统一层高");
  click("定位墙顶 1");
  const preview = last();
  const input = screen.getByLabelText("墙顶 Y");
  fireEvent.change(input, { target: { value: "401" } });
  fireEvent.blur(input);
  click("采用层高");
  expect(last()).toBe(preview);
  click("定位墙顶 2");
  click("采用层高");
  expect(last()).toBe(preview);
  fireEvent.keyDown(screen.getByLabelText("墙顶 Y"), { key: "Escape" });
  click("采用层高");
  expect(last().previews.at(-1)!.actions.at(-1)).toBe("accepted");
});
test("MA9 a distant reference cannot put a near corner beyond the projection limit", () => {
  const floor = [
    [-0.005, -0.005],
    [100, -0.005],
    [100.01, 100],
    [-0.005, 100],
  ];
  const ring = floor.reduce((r, [x, z]) => {
    const { top, bottom } = unproject(x, z, 2);
    return addPair(r, top, bottom.v);
  }, blank);
  const { last } = harness(closeRing(ring), true);
  click("整圈拉直预览");
  click("采用建议");
  click("统一层高");
  click("定位墙顶 3");
  const before = last();
  enterPixel("墙顶 Y", "0.01");
  expect(last()).toBe(before);
  click("定位墙顶 1");
  click("采用层高");
  expect(last()).toBe(before);
  fireEvent.keyDown(screen.getByLabelText("墙顶 Y"), { key: "Escape" });
  enterPixel("墙顶 Y", "399.99");
  click("定位墙顶 3");
  click("采用层高");
  expect(last().previews.at(-1)!.actions.at(-1)).toBe("accepted");
  checkDrawing(last(), true, undefined, true);
});
test("MA9 a single top drives a cancellable ceiling preview, never the floor", () => {
  const { canvas, save, last } = harness(measuredRoom, true);
  click("整圈拉直预览");
  click("采用建议");
  const base = last().ring;
  click("统一层高");
  click("定位墙顶 1");
  const suggestion = () => last().previews.at(-1)!.output.pairs;
  click("以此墙顶为准");
  expect(suggestion()[0].top.v).toBeCloseTo(base.pairs[0].top.v, 10);
  enterPixel("墙顶 Y", "278.5");
  expect(suggestion()[0].top.v).toBeCloseTo(278.5 / 800, 10);
  click("局部放大");
  const loupe = document.querySelector(".pe-loupe")!;
  fireEvent.load(loupe.querySelector("image")!);
  const centered = last();
  fireEvent.click(loupe, { clientX: 400, clientY: 199.6 });
  expect(last()).toBe(centered);
  fireEvent.click(loupe, { clientX: 400, clientY: 197 });
  expect(suggestion()[0].top.v).toBeLessThan(278.5 / 800);
  enterPixel("墙顶 Y", "278.5");
  const before = last();
  enterPixel("墙顶 Y", "400");
  expect(last()).toBe(before);
  const top = canvas.querySelector('.pe-overlay [data-part="top"]')!;
  const start = { pointerId: 1, button: 0, clientX: suggestion()[0].top.u * 800, clientY: 139.25 };
  const end = { ...start, clientX: start.clientX + 30, clientY: 145 };
  save.mockClear();
  fireEvent.pointerDown(top, start);
  fireEvent.pointerMove(canvas, end);
  expect(+screen.getByLabelText<HTMLInputElement>("墙顶 Y").value).toBeCloseTo(290);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(save).not.toHaveBeenCalled();
  expect(+screen.getByLabelText<HTMLInputElement>("墙顶 Y").value).toBeCloseTo(278.5);
  fireEvent.pointerDown(top, start);
  fireEvent.pointerMove(canvas, end);
  fireEvent.pointerUp(canvas, end);
  expect(save).toHaveBeenCalledTimes(1);
  expect(last().ring).toEqual(base);
  expect(suggestion()[0].top.v).toBeCloseTo(290 / 800, 10);
  click("采用层高");
  for (const [i, p] of last().ring.pairs.entries()) {
    expect(p.bottom).toEqual(base.pairs[i].bottom);
    expect(p.top.u).toBe(base.pairs[i].top.u);
    expect(project(p)!.h).toBeCloseTo(project(last().ring.pairs[0])!.h, 9);
  }
  checkDrawing(last(), true, undefined, true);
  click("撤销");
  expect(last().ring).toEqual(base);
});
test("MA9 level has a separate acceptance and undo step, tied to this whole fit", () => {
  const { last } = harness(measuredRoom, true);
  click("整圈拉直预览");
  expect(screen.queryByRole("button", { name: "统一层高" })).toBeNull();
  click("采用建议");
  const base = last().ring;
  click("统一层高");
  fireEvent.change(screen.getByLabelText("目标层高"), { target: { value: "1.82" } });
  expect(last().ring).toEqual(base);
  click("采用层高");
  const result = last();
  for (const [i, p] of result.ring.pairs.entries()) {
    expect(p.bottom).toEqual(base.pairs[i].bottom);
    expect(project(p)!.h).toBeCloseTo(1.82, 8);
  }
  checkDrawing(result, true, undefined, true);
  expect(() => checkDrawing(result, true)).toThrow();
  const forged = structuredClone(result);
  forged.previews[1].options.level!.height = 2;
  expect(() => checkDrawing(forged, true, undefined, true)).toThrow();
  click("撤销");
  expect(last().ring).toEqual(base);
  click("重做");
  expect(last().ring).toEqual(result.ring);
  click("撤销");
  click("撤销");
  expect(screen.queryByRole("button", { name: "统一层高" })).toBeNull();
});
test("MA7 close and preview fits the whole ring beyond small shifts, then replays and undoes", () => {
  const sketch = [
    [-1, -1],
    [1, -0.94],
    [1.17, 1],
    [-0.98, 1.04],
  ].reduce((r, [x, z]) => {
    const { top, bottom } = unproject(x, z, 2);
    return addPair(r, top, bottom);
  }, blank);
  const { last } = harness(sketch, true);
  click("闭合并预览整圈");
  const before = last().ring;
  expect(before.closed).toBe(true);
  expect(before.pairs.map((p) => p.bottom)).toEqual(sketch.pairs.map((p) => p.bottom));
  expect(last().previews[0].options).toEqual({ method: "straighten" });
  expect(screen.getByText(/最大位移.*px/)).toBeTruthy();
  click("采用建议");
  expect(screen.getByText(/已采用.*4.*角/)).toBeTruthy();
  const firstEdge = () =>
    screen
      .getByTestId("plan")
      .querySelector(".pe-plan-primary .pe-stroke")!
      .getAttribute("d")!
      .split(" ");
  const aligned = firstEdge();
  expect(Number(aligned[1])).toBeCloseTo(Number(aligned[3]), 6);
  const applied = last();
  click("切回相机方向");
  expect(firstEdge()).not.toEqual(aligned);
  expect(last()).toBe(applied);
  const points = last().ring.pairs.map(project);
  expect(points.map((_, i) => cornerAngle(points, i))).toEqual([90, 90, 90, 90]);
  checkDrawing(JSON.parse(JSON.stringify(last())), true);
  click("撤销");
  expect(last().ring).toEqual(before);
});

test("MA2 a corner snaps across the seam only on release near its own endpoint, Alt keeps the pointer", () => {
  const original = structuredClone(room);
  const p = original.pairs[0];
  p.top.u = p.bottom.u = 790 / 800;
  const candidate = structuredClone(original);
  candidate.pairs[0].top.u = candidate.pairs[0].bottom.u = 2 / 800;
  const apply = vi.fn(),
    move = vi.fn();
  render(
    <Panorama
      src="local.jpg"
      lang="zh"
      room={surfaces(original)}
      proposal={surfaces(candidate)}
      snap={{ id: p.id, apply }}
      view={FULL}
      selection={null}
      add={false}
      readOnly={false}
      onMove={move}
      onSelect={vi.fn()}
      onClickAt={vi.fn()}
      onStroke={vi.fn()}
      onDragging={vi.fn()}
      setView={vi.fn()}
    />,
  );
  const canvas = screen.getByTestId("panorama");
  fireEvent.load(canvas.querySelector("image")!);
  const near = { pointerId: 1, button: 0, clientX: 798, clientY: 104 };
  function drag() {
    fireEvent.pointerDown(canvas.querySelector('.pe-drawing [data-part="top"]')!, {
      ...near,
      clientX: 790,
    });
    fireEvent.pointerMove(canvas, near);
    expect(canvas.querySelector(".pe-overlay .pe-target")).toBeTruthy();
  }
  drag();
  fireEvent.keyDown(window, { key: "Alt", altKey: true });
  expect(canvas.querySelector(".pe-overlay .pe-target")).toBeNull();
  fireEvent.pointerUp(canvas, { ...near, altKey: true });
  expect(move).toHaveBeenCalledWith(p.id, "top", { u: 798 / 800, v: 104 / 400 });
  drag();
  fireEvent.pointerUp(canvas, { ...near, clientX: 780 });
  expect(move).toHaveBeenCalledTimes(2);
  drag();
  expect(apply).not.toHaveBeenCalled();
  fireEvent.pointerUp(canvas, near);
  expect(apply).toHaveBeenCalledTimes(1);
  expect(move).toHaveBeenCalledTimes(2);
});
test("MA1/MA4 opening the panel alone never changes geometry; an adopted preview can be undone and logged", () => {
  const { save, last } = harness(measuredRoom, true);
  click("曼哈顿规整");
  expect(save).not.toHaveBeenCalled();
  click("查看建议");
  const shown = last();
  expect(shown.previews).toHaveLength(1);
  expect(shown.previews[0].options.method).toBe("gentle");
  expect(screen.getByText(/最大位移.*px/)).toBeTruthy();
  checkDrawing(shown, true);
  expect(shown.previews[0].actions).toEqual(["shown"]);
  expect(shown.ring).toEqual(shown.previews[0].input);
  const apply = button("采用建议");
  apply.focus();
  fireEvent.click(apply);
  expect(last().ring).toEqual(shown.previews[0].output);
  fireEvent.keyDown(document.activeElement!, { key: "z", ctrlKey: true });
  expect(last().ring).toEqual(shown.ring);
  expect(last().previews[0].actions).toEqual(["shown", "accepted", "undone"]);
});
test("MA5 recomputing from the sketch retains B and its stroke history", () => {
  const { last } = harness(measuredRoom, true);
  click("选择第 2 个角");
  click("曼哈顿规整");
  click("查看建议");
  click("保留此角");
  const [first, revised] = last().previews;
  expect(first.actions).toEqual(["shown", "invalidated"]);
  expect(revised.input).toEqual(first.input);
  expect(revised.output.pairs[1]).toEqual(first.input.pairs[1]);
  click("选择第 4 个角");
  expect(screen.queryByRole("button", { name: "保留此角" })).toBeNull();
  click("采用建议");
  const copy: Drawing = JSON.parse(JSON.stringify(last()));
  checkDrawing(copy, true);
  const mislabeled: Drawing = structuredClone(copy);
  mislabeled.previews[1].output.pairs[1].top.source = "assist";
  mislabeled.ring.pairs[1].top.source = "assist";
  expect(() => checkDrawing(mislabeled, true)).toThrow();
  delete copy.ring.pairs[1].stroke;
  expect(() => checkDrawing(copy, true)).toThrow();
});
test("MA5/MA6 a manual range cannot bypass the shift limit and single options are not previews", () => {
  const mixed = closeRing(
    measuredRoom.pairs.reduce((r, { top, bottom }, i) => {
      const offset = i % 2 ? 0 : 0.015;
      return addPair(r, { u: top.u - offset, v: top.v }, { u: bottom.u + offset, v: bottom.v });
    }, blank),
  );
  const { save, last } = harness(mixed, true);
  click("曼哈顿规整");
  expect(save).not.toHaveBeenCalled();
  for (const range of ["整圈", "局部"]) {
    click(range);
    click("查看建议");
    expect(screen.queryByRole("button", { name: "采用建议" })).toBeNull();
    expect(screen.queryByRole("button", { name: "预览单角 2" })).toBeNull();
  }
  click("小幅优先");
  click("查看建议");
  expect(save).toHaveBeenCalledTimes(3);
  expect(last()).toEqual({
    blockedFits: 3,
    ring: updateBaselines(blank, mixed),
    sequence: 0,
    past: [],
    future: [],
    previews: [],
  });
  expect(screen.queryByRole("button", { name: "采用建议" })).toBeNull();
  expect(screen.queryByRole("button", { name: "只调这一角" })).toBeNull();
  click("预览单角 2");
  const { previews, ring } = last();
  expect(previews).toHaveLength(1);
  expect(previews[0].options.method).toBe("right");
  expect(previews[0].options.edges?.[1]).toBe(ring.pairs[1].id);
  expect(previews[0].input).toEqual(ring);
});
test("MA6 single-corner refinement keeps the neighbours and changes only the selected depth", () => {
  const { last } = harness(measuredRoom, true);
  click("选择第 3 个角");
  click("曼哈顿规整");
  click("只调这一角");
  const p = last().previews[0];
  expect(p.options.method).toBe("right");
  expect(screen.getByText(/夹角 .*° → 90°/)).toBeTruthy();
  expect(screen.getAllByRole("button", { name: /定位墙段/ })[0].textContent).toContain("2–3");
  const { pairs } = p.output;
  expect(pairs.filter((pair, i) => pair !== p.input.pairs[i])).toEqual([pairs[2]]);
  expect(pairs[2].bottom.u).toBeCloseTo(612 / 1024);
  checkDrawing(last(), true);
});
test("MA9 height changes keep the chosen 3D comparison until adoption", () => {
  const update = vi.fn();
  vi.spyOn(scene, "createScene").mockReturnValue({ update, dispose: vi.fn(), fit: vi.fn() });
  const { last } = harness(measuredRoom, true);
  click("整圈拉直预览");
  click("采用建议");
  const base = last().ring;
  click("三维");
  click("原稿");
  click("统一层高");
  const model = () => update.mock.calls.at(-1)![0];
  expect(model().comparison).toBe("after");
  click("叠加");
  fireEvent.change(screen.getByLabelText("目标层高"), { target: { value: "1.82" } });
  expect(model().comparison).toBe("overlay");
  expect(model().proposal.points[0].h).toBeCloseTo(1.82, 8);
  click("俯视图");
  const calls = update.mock.calls.length;
  fireEvent.change(screen.getByLabelText("目标层高"), { target: { value: "1.85" } });
  expect(update).toHaveBeenCalledTimes(calls);
  click("三维");
  expect(model().proposal.points[0].h).toBeCloseTo(1.85, 8);
  click("原稿");
  fireEvent.change(screen.getByLabelText("目标层高"), { target: { value: "1.89" } });
  expect(model().comparison).toBe("before");
  expect(last().ring).toEqual(base);
  click("采用层高");
  expect(model().comparison).toBe("after");
  expect(model().proposal.points[0].h).toBeCloseTo(1.89, 8);
});

test("MA2 switching 3D layers after adoption leaves the draft alone and expires on edit", () => {
  const update = vi.fn();
  const renderer = vi
    .spyOn(scene, "createScene")
    .mockReturnValue({ update, dispose: vi.fn(), fit: vi.fn() });
  try {
    const { last, canvas } = harness(measuredRoom, true);
    click("整圈拉直预览");
    click("采用建议");
    const saved = last();
    click("三维");
    click("原稿");
    expect(update.mock.calls.at(-1)![0].room.ring).toEqual(saved.previews[0].input);
    click("修正后");
    expect(last()).toBe(saved);
    fireEvent.keyDown(canvas, { key: "ArrowDown" });
    expect(screen.queryByRole("button", { name: "修正后" })).toBeNull();
  } finally {
    renderer.mockRestore();
  }
});

test("MA4 manual edit after a preview invalidates the suggestion and the displayed overlay", () => {
  const { canvas, last } = harness(measuredRoom, true);
  click("选择第 1 个角");
  click("曼哈顿规整");
  click("查看建议");
  expect(canvas.querySelector(".pe-overlay")).not.toBeNull();
  fireEvent.keyDown(canvas, { key: "ArrowLeft" });
  expect(last().previews[0].actions).toEqual(["shown", "invalidated"]);
  expect(canvas.querySelector(".pe-overlay")).toBeNull();
  expect(screen.queryByRole("button", { name: "采用建议" })).toBeNull();
});
test("MA2 a local fit can span the seam and stores its actual selected edges and reference wall", () => {
  const { last, save } = harness(measuredRoom, true);
  const { pairs } = measuredRoom;
  click("曼哈顿规整");
  click("局部");
  fireEvent.change(screen.getByRole("combobox", { name: "起始墙" }), {
    target: { value: pairs[3].id },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "截止墙" }), {
    target: { value: pairs[0].id },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "方向基准" }), {
    target: { value: pairs[2].id },
  });
  expect(save).not.toHaveBeenCalled();
  click("查看建议");
  expect(save).toHaveBeenCalledTimes(1);
  expect(last()).toEqual({
    ring: updateBaselines(blank, measuredRoom),
    sequence: 0,
    past: [],
    future: [],
    previews: [],
    blockedFits: 1,
  });
  fireEvent.change(screen.getByRole("combobox", { name: "方向基准" }), {
    target: { value: pairs[1].id },
  });
  click("查看建议");
  const preview = last().previews[0];
  expect(preview.options).toEqual({
    edges: [pairs[3].id, pairs[0].id],
    axis: pairs[1].id,
    method: "range",
  });
  expect(preview.output.pairs[2]).toEqual(preview.input.pairs[2]);
  click("放弃建议");
  expect(last().ring).toEqual(preview.input);
  expect(last().previews[0].actions).toEqual(["shown", "dismissed"]);
});

test("MA2 direction checks preserve a locked slope and expose a worse neighbouring wall on the same axes", () => {
  const outline = closeRing(
    [
      // A small correction to wall 1 leaves a larger, visible error on wall 2.
      [-2, -1.53],
      [1, -1.5],
      [1.6, -1.44],
      [1.844, 1],
      [-1.5, 1],
      [-2, 0.6],
    ].reduce<Ring>((r, [x, z]) => {
      const { top, bottom } = unproject(x, z, 2);
      return addPair(r, top, bottom);
    }, blank),
  );
  const { canvas, last, save } = harness(outline, true);
  click("曼哈顿规整");
  expect(screen.getByText(/平行或垂直/)).toBeTruthy();
  const wall = (i: number) =>
    canvas.querySelector(`.pe-drawing [data-part="wall"][data-pair="${outline.pairs[i].id}"]`)!;
  pointer(wall(4), 600, 110);
  click("锁定选中墙段");
  pointer(wall(0), 125, 110);
  click("局部");
  pointer(wall(3), 520, 110);
  click("以墙段 4–5 为基准");
  expect((screen.getByLabelText("方向基准") as HTMLSelectElement).value).toBe(outline.pairs[3].id);
  expect((screen.getByLabelText("起始墙") as HTMLSelectElement).value).toBe(outline.pairs[0].id);
  expect(save).toHaveBeenCalledTimes(1);
  click("查看建议");
  expect(screen.getByText(/局部.*1 段/)).toBeTruthy();
  expect(button("定位墙段 1–2").textContent).toMatch(/参与规整.*0\.57°.*0\.00°/);
  expect(button("定位墙段 2–3").textContent).toMatch(/牵动邻墙.*5\.71°.*7\.88°/);
  expect(button("定位墙段 3–4").textContent).toMatch(/选区外.*5\.71°.*5\.71°/);
  expect(button("定位墙段 5–6").textContent).toMatch(/已锁定.*38\.66°.*38\.66°/);
  click("未锁定墙最大偏差 2–3 · 7.88°");
  expect(wall(1).classList.contains("pe-picked")).toBe(true);
  expect(screen.queryByText(/整圈/)).toBeNull();
  const ghost = canvas.querySelector(".pe-overlay")!;
  const ids = (part: string) =>
    [...ghost.querySelectorAll('[data-copy="0"] [data-part="' + part + '"]')].map((mark) =>
      mark.getAttribute("data-pair"),
    );
  expect(ids("wall")).toEqual([0, 1, 5].map((i) => outline.pairs[i].id));
  expect(ids("top")).toEqual(outline.pairs.slice(0, 2).map((p) => p.id));
  expect(ids("bottom")).toEqual(ids("top"));
  const plan = screen.getByTestId("plan").querySelector(".pe-plan-ghost")!;
  expect(plan.querySelectorAll(".pe-stroke")).toHaveLength(3);
  expect(plan.querySelectorAll(".pe-end")).toHaveLength(2);
  expect(plan.querySelector("polygon")).toBeNull();
  click("定位墙段 1–2");
  click("定位墙段 2–3");
  expect(wall(1).classList.contains("pe-picked")).toBe(true);
  expect(
    screen.getByTestId("plan").querySelector(".pe-plan-primary .pe-picked .pe-hit"),
  ).toBeTruthy();
  click("显示建议");
  expect(canvas.querySelector(".pe-overlay")).toBeNull();
  expect(save).toHaveBeenCalledTimes(2);
  expect(last().ring).toEqual(last().previews[0].input);
});

test("MA2/DR3 range follows physical walls around the seam without crossing a virtual closure", () => {
  const [a, b, c, d] = room.pairs;
  const { save } = harness(
    {
      ...room,
      closure: { groupId: "door-1", from: b.id, to: c.id, evidence: "visible" },
    },
    true,
  );
  click("曼哈顿规整");
  click("局部");
  const values = (name: string) =>
    [...(screen.getByLabelText(name) as HTMLSelectElement).options].map((o) => o.value);
  expect(values("方向基准")).not.toContain(b.id);
  expect(values("起始墙")).not.toContain(b.id);
  fireEvent.change(screen.getByLabelText("起始墙"), { target: { value: d.id } });
  expect(values("截止墙")).toEqual([d.id, a.id]);
  expect(screen.getByText(/封口.*2–3/)).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
});
