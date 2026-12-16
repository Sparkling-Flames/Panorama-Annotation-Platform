import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { mockViewport } from "../../tests/viewport.ts";
import type { Drawing } from "../model.ts";
import { Editor } from "./Editor.tsx";
import { checkDrawing } from "../validation/drawing.ts";
import { addPair } from "./editing.ts";
import { blank, room, measuredRoom, harness, button, click, pointer } from "../../tests/editor.tsx";

mockViewport();

test("ED7 俯视短墙的重叠热区选最近角，点编号仍选对应角", () => {
  const first = addPair(blank, { u: 0.5, v: 0.25 }, 0.75);
  harness(addPair(first, { u: 0.504, v: 0.25 }, 0.75));
  const second = screen.getByTestId("plan").querySelectorAll(".pe-plan-point")[1];
  // The first center (395.7, 28) also lies inside the second 11 px hit circle.
  fireEvent.click(second.querySelector('[fill="transparent"]')!, { clientX: 396, clientY: 28 });
  expect(button("选择第 1 个角").getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(second.querySelector("text")!);
  expect(button("选择第 2 个角").getAttribute("aria-pressed")).toBe("true");
});

test("ED8 changing the perspective and returning to the panorama never edits observations", () => {
  const { save } = harness(room);
  click("透视图");
  const pane = screen.getByLabelText("局部透视");
  fireEvent.wheel(pane, { deltaY: -10 });
  click("选择第 2 个角");
  click("俯视图");
  expect(save).not.toHaveBeenCalled();
});
test("ED1 loading an 8K panorama cannot leave a pair drawn on an empty background", () => {
  const { canvas, save } = harness(blank, false, false, false);
  pointer(canvas, 200, 100);
  pointer(canvas, 202, 300);
  expect(save).not.toHaveBeenCalled();
  expect(canvas.getAttribute("aria-busy")).toBe("true");
  expect(screen.getByText("正在加载全景…")).toBeTruthy();
  fireEvent.load(canvas.querySelector("image")!);
  expect(canvas.getAttribute("aria-busy")).toBe("false");
  pointer(canvas, 200, 100);
  pointer(canvas, 202, 300);
  expect(save).toHaveBeenCalledTimes(1);
});
test("ED1 a failed image leaves the cause visible and cannot collect unseen clicks", () => {
  const { canvas, save } = harness(blank, false, false, false);
  fireEvent.error(canvas.querySelector("image")!);
  expect(screen.getByText(/全景加载失败/)).toBeTruthy();
  pointer(canvas, 200, 100);
  pointer(canvas, 202, 300);
  expect(save).not.toHaveBeenCalled();
});
test("ED4 the magnifier waits for its own photo before accepting refinements", () => {
  const { save } = harness(room);
  click("选择第 1 个角");
  click("局部放大");
  const loupe = document.querySelector(".pe-loupe")!;
  fireEvent.click(loupe, { clientX: 424, clientY: 208 });
  expect(save).not.toHaveBeenCalled();
  fireEvent.load(loupe.querySelector("image")!);
  fireEvent.click(loupe, { clientX: 424, clientY: 208 });
  expect(save).toHaveBeenCalledTimes(1);
});
test("ED1 consecutive points commit once per pair; cancelling a half pair, dragging to pan and scrolling never edit", () => {
  const { save, last, canvas, busy } = harness();
  pointer(canvas, 792, 100);
  expect(save).not.toHaveBeenCalled();
  expect(busy).toHaveBeenLastCalledWith(true);
  pointer(canvas, 8, 300);
  expect(save).toHaveBeenCalledTimes(1);
  expect(last().ring.pairs[0].top.u).toBeCloseTo(0.99);
  expect(last().ring.pairs[0].bottom.u).toBeCloseTo(0.01);
  pointer(canvas, 140, 120);
  pointer(canvas, 143, 279);
  expect(last().ring.pairs).toHaveLength(2);
  pointer(canvas, 200, 100);
  fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: 220, clientY: 147 });
  fireEvent.pointerMove(canvas, { pointerId: 1, buttons: 1, clientX: 370, clientY: 167 });
  fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 370, clientY: 167 });
  fireEvent.wheel(canvas, { deltaY: -80, clientX: 210, clientY: 180 });
  click("取消本对");
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(save).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("button", { name: "曼哈顿规整" })).toBeNull();
  click("撤销");
  expect(last().ring.pairs).toHaveLength(1);
  click("重做");
  expect(last().ring.pairs).toHaveLength(2);
});
test("ED2 locking X keeps the raw second click and moves both columns as one edit", () => {
  const { canvas, last } = harness();
  click("锁定 X");
  click("局部放大");
  pointer(canvas, 792, 100);
  fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 8, clientY: 300 });
  const photo = document.querySelector(".pe-loupe image")!;
  const x = Number(photo.getAttribute("width")) * 0.99;
  expect(photo.parentElement?.getAttribute("transform")).toContain("translate(" + (400 - x) + " ");
  pointer(canvas, 8, 300);
  const pair = last().ring.pairs[0];
  expect(pair.bottom.u).toBe(pair.top.u);
  expect(pair.bottom.original.u).toBeCloseTo(0.01);
  expect(last().past).toHaveLength(1);
  click("选择第 1 个角");
  fireEvent.keyDown(canvas, { key: "ArrowRight" });
  const { top, bottom } = last().ring.pairs[0];
  expect(top.u).toBe(bottom.u);
  expect(top.u).toBeCloseTo(pair.top.u + 1 / 1600, 7);
  expect(top.v).toBe(pair.top.v);
  checkDrawing(last(), false);
  click("撤销");
  expect(last().ring.pairs[0]).toEqual(pair);
  click("锁定 X");
});

test("ED4 moving a corner to its final number follows its ID and undoes in one step", () => {
  const { last } = harness(room);
  click("选择第 4 个角");
  fireEvent.change(screen.getByLabelText("移到第几位"), { target: { value: "2" } });
  expect(last().ring.pairs.map((p) => p.id)).toEqual([0, 3, 1, 2].map((i) => room.pairs[i].id));
  expect(button("选择第 2 个角").getAttribute("aria-pressed")).toBe("true");
  fireEvent.keyDown(document.activeElement!, { key: "z", ctrlKey: true });
  expect(last().ring.pairs.map((p) => p.id)).toEqual(room.pairs.map((p) => p.id));
});

test("ED1/ED2 one downward stroke fixes the column and creates one undoable pair", () => {
  const { canvas, save, last } = harness();
  const start = { pointerId: 1, button: 0, clientX: 797, clientY: 77 };
  const end = { ...start, clientX: 819, clientY: 303 };
  for (const action of ["cancel", "pan", "draw"]) {
    fireEvent.pointerDown(canvas, { ...start, shiftKey: action === "pan" });
    fireEvent.pointerMove(canvas, { ...end, buttons: 1 });
    expect(save).not.toHaveBeenCalled();
    if (action === "cancel") fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(canvas, end);
    if (action === "pan") click("恢复全景");
  }
  expect(save).toHaveBeenCalledTimes(1);
  const [p] = last().ring.pairs;
  expect(p.stroke).toBe(true);
  expect(p.top.u).toBeCloseTo(797 / 800);
  expect(p.bottom.u).toBe(p.top.u);
  expect(p.bottom.v).toBeCloseTo(303 / 400);
  click("撤销");
  expect(last().ring.pairs).toEqual([]);
  click("重做");
  expect(last().ring.pairs[0]).toEqual(p);
  checkDrawing(last(), false);
});
test("ED1/ED3 control the gap before the next pair, then explicitly fill and close", () => {
  const { canvas, last } = harness();
  for (const x of [89, 300, 500, 700]) {
    if (x === 500) click("此处断开");
    pointer(canvas, x, 110);
    pointer(canvas, x, 295);
  }
  expect(last().ring.pairs[1].gapAfter).toBe(true);
  click("闭合轮廓");
  expect(last().ring.closed).toBe(false);
  expect(last().ring.pairs[3].gapAfter).toBe(false);
  click("选择第 2 个角");
  click("补齐并闭合");
  expect(last().ring.closed).toBe(true);
  click("撤销");
  expect(last().ring.closed).toBe(false);
});
test("ED7 holding the photo button and losing focus preserves a pending fit", () => {
  const { save, last } = harness(measuredRoom, true);
  click("整圈拉直预览");
  const pending = last();
  const peek = button("按住看原图");
  fireEvent.pointerDown(peek, { pointerId: 1, button: 0 });
  expect(peek.getAttribute("aria-pressed")).toBe("true");
  fireEvent.blur(window);
  expect(peek.getAttribute("aria-pressed")).toBe("false");
  fireEvent.keyDown(peek, { key: " " });
  fireEvent.keyDown(peek, { key: "Delete" });
  expect(save).toHaveBeenCalledTimes(1);
  fireEvent.keyUp(peek, { key: "Delete" });
  expect(peek.getAttribute("aria-pressed")).toBe("true");
  fireEvent.keyUp(peek, { key: " " });
  expect(peek.getAttribute("aria-pressed")).toBe("false");
  expect(save).toHaveBeenCalledTimes(1);
  expect(last()).toBe(pending);
  expect(button("采用建议")).toBeTruthy();
});
test("ED7 dragging a label across the seam moves its endpoint by the drag distance", () => {
  const { canvas, last, save } = harness(room);
  const tag = canvas.querySelector(".pe-index rect")!;
  fireEvent.pointerDown(tag, { pointerId: 1, button: 0, clientX: 98, clientY: 83 });
  fireEvent.pointerMove(canvas, { pointerId: 1, clientX: -6, clientY: 89 });
  const live = () => canvas.querySelector('[data-part="top"]')!.getAttribute("transform");
  expect(live()).toBe("translate(794.4 110)");
  fireEvent.pointerUp(canvas, { pointerId: 1, clientX: -6, clientY: 89 });
  expect(save).toHaveBeenCalledTimes(1);
  expect(live()).toBe("translate(794.4 110)");
  expect(last().ring.pairs[0].top.original).toEqual(room.pairs[0].top.original);
});
test("ED4 dragging is one edit; Escape and typing in a text field cannot edit coordinates", () => {
  const { canvas, last, save } = harness(room);
  const top = canvas.querySelector('[data-part="top"]')!;
  fireEvent.pointerDown(top, { pointerId: 1, button: 0, clientX: 100, clientY: 104 });
  fireEvent.pointerMove(canvas, { pointerId: 1, buttons: 1, clientX: 109, clientY: 113 });
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 109, clientY: 113 });
  expect(save).not.toHaveBeenCalled();
  fireEvent.pointerDown(top, { pointerId: 2, button: 0, clientX: 100, clientY: 104 });
  fireEvent.pointerMove(canvas, { pointerId: 2, buttons: 1, clientX: 124, clientY: 116 });
  fireEvent.pointerMove(canvas, { pointerId: 2, buttons: 1, clientX: 148, clientY: 122 });
  fireEvent.pointerUp(canvas, { pointerId: 2, clientX: 148, clientY: 122 });
  expect(save).toHaveBeenCalledTimes(1);
  expect(last().ring.pairs[0].top.u).toBeCloseTo(0.185);
  expect(last().ring.pairs[0].bottom).toEqual(room.pairs[0].bottom);
  const input = document.createElement("input");
  document.body.appendChild(input);
  fireEvent.keyDown(input, { key: "ArrowRight" });
  input.remove();
  expect(save).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
  expect(last().ring.pairs[0].top.u).toBeCloseTo(0.185 + 10 / 1600);
});
test("ED5 missing WebGL preserves an editable main view, read-only review cannot trigger any edits", () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const { save, canvas } = harness(room, true, true);
  click("三维");
  expect(screen.getByText(/WebGL/)).toBeTruthy();
  pointer(canvas, 123, 354);
  fireEvent.keyDown(window, { key: "Delete" });
  expect(screen.queryByRole("button", { name: "曼哈顿规整" })).toBeNull();
  expect(screen.queryByRole("button", { name: "连续添加" })).toBeNull();
  expect(save).not.toHaveBeenCalled();
});
test("ED4 keyboard shortcuts only work inside the editor, never on a wall, modal or underlying control", () => {
  const { canvas, save } = harness(room);
  const external = document.createElement("button");
  document.body.appendChild(external);
  click("选择第 1 个角");
  external.focus();
  fireEvent.keyDown(external, { key: "Delete" });
  external.remove();
  expect(save).not.toHaveBeenCalled();
  const veil = document.createElement("div");
  veil.className = "veil busy";
  document.body.appendChild(veil);
  canvas.focus();
  fireEvent.keyDown(canvas, { key: "ArrowDown" });
  veil.remove();
  expect(save).not.toHaveBeenCalled();
  const wall = canvas.querySelector('[data-part="wall"]')!;
  pointer(wall, 100, 100);
  fireEvent.keyDown(canvas, { key: "Delete" });
  expect(save).not.toHaveBeenCalled();
  click("选择第 1 个角");
  fireEvent.keyDown(canvas, { key: "Delete" });
  expect(save).toHaveBeenCalledTimes(1);
});
test("ED4 insertion keeps the selected wall intact before the first click, including keyboard deletion", () => {
  const { canvas, last, save } = harness(room);
  click("选择第 1 个角");
  click("插入转角");
  expect((button("后移一位") as HTMLButtonElement).disabled).toBe(true);
  expect((button("删除转角") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.keyDown(canvas, { key: "Delete" });
  expect(save).not.toHaveBeenCalled();
  pointer(canvas, 200, 80);
  pointer(canvas, 200, 320);
  expect(save).toHaveBeenCalledTimes(1);
  const { pairs } = last().ring;
  expect(pairs).toHaveLength(5);
  expect(pairs[0].id).toBe(room.pairs[0].id);
  expect(pairs[1].top.u).toBeCloseTo(0.25);
  expect(pairs[2].id).toBe(room.pairs[1].id);
  click("插入转角");
  click("取消本对");
  expect((button("后移一位") as HTMLButtonElement).disabled).toBe(false);
  fireEvent.keyDown(canvas, { key: "Delete" });
  expect(last().ring.pairs.map((p) => p.id)).toEqual(room.pairs.map((p) => p.id));
});
test("ED4/MA4 splitting a referenced wall invalidates the fit scope until undo or explicit reselection", () => {
  const { canvas, last } = harness(room, true);
  click("曼哈顿规整");
  fireEvent.change(screen.getByRole("combobox", { name: "方向基准" }), {
    target: { value: room.pairs[0].id },
  });
  click("关闭规整面板");
  click("选择第 1 个角");
  click("插入转角");
  expect((button("曼哈顿规整") as HTMLButtonElement).disabled).toBe(true);
  pointer(canvas, 200, 80);
  pointer(canvas, 200, 320);
  expect(last().ring.pairs).toHaveLength(5);
  click("曼哈顿规整");
  expect((button("查看建议") as HTMLButtonElement).disabled).toBe(true);
  expect(button("重选范围")).toBeTruthy();
  click("撤销");
  click("曼哈顿规整");
  expect((screen.getByRole("combobox", { name: "方向基准" }) as HTMLSelectElement).value).toBe(
    room.pairs[0].id,
  );
  expect((button("查看建议") as HTMLButtonElement).disabled).toBe(false);
});
test("RV1 read-only toolbar, invalid geometry and loupe still expose original coordinates and endpoint source", () => {
  const invalid = structuredClone(room);
  invalid.pairs[0].bottom.v = 0.44;
  invalid.pairs[0].bottom.source = "manual";
  const value: Drawing = { ring: invalid, sequence: 1, past: [], future: [], previews: [] };
  const save = vi.fn();
  const base = {
    src: "local.jpg",
    width: 1600,
    height: 800,
    lang: "zh" as const,
    assist: false,
    value,
    onChange: save,
    readOnly: true,
    overlay: room,
  };
  const ui = render(<Editor {...base} />);
  click("显示对照");
  expect(screen.getByTestId("panorama").querySelector(".pe-overlay")).toBeNull();
  ui.rerender(<Editor {...base} readOnlyToolbar={<span>首答与修订</span>} />);
  expect(screen.getByText("首答与修订")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "显示对照" })).toBeNull();
  expect(screen.getByTestId("panorama").querySelector(".pe-overlay")).not.toBeNull();
  click("选择第 1 个角");
  expect(screen.getByText(/手动调整.*初始点位.*200, 608/)).toBeTruthy();
  expect(screen.getByText(/下端点移到地平线下方/)).toBeTruthy();
  click("局部放大");
  expect(screen.getByText("选择端点查看细节")).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
});
test("ED7 overlapping hit areas select the closest endpoint, including across the seam", () => {
  const tight = structuredClone(room);
  tight.pairs[0].bottom.u = 0.995;
  tight.pairs[1].bottom.u = 0.005;
  const { canvas } = harness(tight);
  // The later transparent circle covers the first point, eight screen pixels away.
  const overlap = canvas.querySelectorAll('[data-copy="0"] [data-part="bottom"]')[1];
  pointer(overlap, 796, 304);
  expect(button("选择第 1 个角").getAttribute("aria-pressed")).toBe("true");
});
test("ED4 losing focus while dragging cancels the manipulation and clears the unsaved interaction", () => {
  const { canvas, save, busy } = harness(room);
  click("局部放大");
  const lens = () =>
    document.querySelector(".pe-loupe image")!.parentElement!.getAttribute("transform");
  const top = canvas.querySelector('[data-part="top"]')!;
  fireEvent.pointerDown(top, { pointerId: 1, button: 0, clientX: 100, clientY: 104 });
  fireEvent.pointerMove(canvas, { pointerId: 1, buttons: 1, clientX: 126, clientY: 114 });
  expect(busy).toHaveBeenLastCalledWith(true);
  expect(canvas.querySelector('[data-part="top"]')?.getAttribute("transform")).toBe(
    "translate(126 114)",
  );
  const moving = lens();
  expect(moving).toContain("translate(-356 ");
  expect(save).not.toHaveBeenCalled();
  fireEvent.blur(window);
  expect(lens()).not.toBe(moving);
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(canvas.querySelector('[data-part="top"]')?.getAttribute("transform")).toBe(
    "translate(98.4 104)",
  );
  fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 126, clientY: 114 });
  expect(save).not.toHaveBeenCalled();
});
test("ED2 half-turn observations keep the two points without connecting an arbitrary side of the panorama", () => {
  const pair = addPair(blank, { u: 0.2, v: 0.2 }, { u: 0.7, v: 0.8 });
  const { canvas } = harness(pair);
  expect(canvas.querySelector('[data-part="top"]')).not.toBeNull();
  expect(canvas.querySelector('[data-part="bottom"]')).not.toBeNull();
  expect(canvas.querySelector(".pe-vertical")).toBeNull();
});
test("ED4/MA3 selecting a wall exposes both endpoints and protects them without deleting a corner", () => {
  const { canvas, last } = harness(room, true);
  pointer(canvas.querySelector('[data-part="wall"]')!, 155, 100);
  expect(screen.queryByRole("button", { name: "删除转角" })).toBeNull();
  click("锁定墙段");
  expect(last().ring.pairs.map((p) => !!p.locked)).toEqual([true, true, false, false]);
  click("墙段终点 2");
  fireEvent.keyDown(canvas, { key: "ArrowDown" });
  expect(last().ring.pairs[1].bottom.v).toBeCloseTo(0.76 + 1 / 800);
  expect(last().ring.pairs[0].bottom.v).toBe(0.76);
  click("撤销");
  click("撤销");
  expect(last().ring.pairs.every((p) => !p.locked)).toBe(true);
});
