import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { mockViewport } from "../../tests/viewport.ts";
import type { Drawing, Ring } from "../model.ts";
import { Editor } from "./Editor.tsx";
import * as scene from "./scene.ts";
import { Panorama } from "./Panorama.tsx";
import { surfaces } from "./projections.ts";
import { FULL } from "./viewport.ts";
import { checkDrawing } from "../validation/drawing.ts";
import { addPair, closeRing } from "./editing.ts";
import { project, unproject, updateBaselines } from "../geometry/index.ts";
import { cornerAngle } from "../geometry/displacement.ts";

const blank: Ring = { id: "room", closed: false, pairs: [] };
const room = closeRing(
  [0.123, 0.381, 0.623, 0.87].reduce<Ring>(
    (r, u) => addPair(r, { u, v: 0.26 }, { u: u + 0.002, v: 0.76 }),
    blank,
  ),
);

const measuredRoom = closeRing(
  [
    [101, 190, 310],
    [408, 191, 309],
    [612, 191, 309],
    [922, 191, 310],
  ].reduce((r, [u, t, b]) => addPair(r, { u: u / 1024, v: t / 512 }, b / 512), blank),
);

function harness(ring = blank, assist = false, readOnly = false, loaded = true) {
  const save = vi.fn<(d: Drawing) => void>();
  const busy = vi.fn<(busy: boolean) => void>();
  function Wrapper() {
    const [value, set] = useState<Drawing>({
      ring: updateBaselines(blank, ring),
      sequence: 0,
      past: [],
      future: [],
      previews: [],
    });
    return (
      <Editor
        src="local.jpg"
        width={1600}
        height={800}
        lang="zh"
        assist={assist}
        level={assist}
        value={value}
        readOnly={readOnly}
        onBusy={busy}
        onChange={(next) => {
          set(next);
          save(next);
        }}
      />
    );
  }
  render(<Wrapper />);
  const canvas = screen.getByTestId("panorama");
  if (loaded) fireEvent.load(canvas.querySelector("image")!);
  return { save, busy, canvas, last: () => save.mock.calls.at(-1)![0] };
}
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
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
  click("锁定 X");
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
test("ED8 changing the perspective and returning to the panorama never edits observations", () => {
  const { save } = harness(room);
  click("透视图");
  const pane = screen.getByLabelText("局部透视");
  fireEvent.wheel(pane, { deltaY: -10 });
  click("选择第 2 个角");
  click("俯视图");
  expect(save).not.toHaveBeenCalled();
});
function pointer(canvas: Element, x: number, y: number) {
  fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: x, clientY: y });
  fireEvent.pointerUp(canvas, { pointerId: 1, button: 0, clientX: x, clientY: y });
}
mockViewport();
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
