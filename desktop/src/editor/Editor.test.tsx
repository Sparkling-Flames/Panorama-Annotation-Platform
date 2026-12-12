import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Drawing, Ring } from "../model.ts";
import { Editor } from "./Editor.tsx";
import { addPair, closeRing } from "./editing.ts";
import { unproject, updateBaselines } from "../geometry/index.ts";

const blank: Ring = { id: "room", closed: false, pairs: [] };
const room = closeRing(
  [0.123, 0.381, 0.623, 0.87].reduce<Ring>(
    (r, u) => addPair(r, { u, v: 0.26 }, { u: u + 0.002, v: 0.76 }),
    blank,
  ),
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
function pointer(canvas: Element, x: number, y: number) {
  fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: x, clientY: y });
  fireEvent.pointerUp(canvas, { pointerId: 1, button: 0, clientX: x, clientY: y });
}
beforeEach(() => {
  const bounds = {
    x: 0,
    y: 0,
    width: 800,
    height: 400,
    left: 0,
    top: 0,
    right: 800,
    bottom: 400,
    toJSON: () => ({}),
  };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(bounds);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        this.cb(
          [{ target, contentRect: bounds } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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
test("MA1/MA4 opening the panel alone never changes geometry; an adopted preview can be undone and logged", () => {
  const { save, last } = harness(room, true);
  click("曼哈顿规整");
  expect(save).not.toHaveBeenCalled();
  click("查看建议");
  const shown = last();
  expect(shown.previews).toHaveLength(1);
  expect(shown.previews[0].actions).toEqual(["shown"]);
  expect(shown.ring).toEqual(shown.previews[0].input);
  click("采用建议");
  expect(last().ring).toEqual(shown.previews[0].output);
  click("撤销");
  expect(last().ring).toEqual(shown.ring);
  expect(last().previews[0].actions).toEqual(["shown", "accepted", "undone"]);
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
  const { canvas, last } = harness(room, true);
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
  expect(screen.getByText(/手动调整.*首次点击.*200, 608/)).toBeTruthy();
  expect(screen.getByText(/下端点移到地平线下方/)).toBeTruthy();
  click("局部放大");
  expect(screen.getByText("选择端点查看细节")).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
});
test("ED4 losing focus while dragging cancels the manipulation and clears the unsaved interaction", () => {
  const { canvas, save, busy } = harness(room);
  const top = canvas.querySelector('[data-part="top"]')!;
  fireEvent.pointerDown(top, { pointerId: 1, button: 0, clientX: 100, clientY: 104 });
  fireEvent.pointerMove(canvas, { pointerId: 1, buttons: 1, clientX: 126, clientY: 114 });
  expect(busy).toHaveBeenLastCalledWith(true);
  expect(canvas.querySelector('[data-part="top"]')?.getAttribute("transform")).toBe(
    "translate(126 114)",
  );
  expect(save).not.toHaveBeenCalled();
  fireEvent.blur(window);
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
  const { last } = harness(room, true);
  click("曼哈顿规整");
  click("局部");
  fireEvent.change(screen.getByRole("combobox", { name: "起始墙" }), {
    target: { value: room.pairs[3].id },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "截止墙" }), {
    target: { value: room.pairs[0].id },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "方向基准" }), {
    target: { value: room.pairs[2].id },
  });
  click("查看建议");
  const preview = last().previews[0];
  expect(preview.options).toEqual({
    edges: [room.pairs[3].id, room.pairs[0].id],
    axis: room.pairs[2].id,
  });
  expect(preview.output.pairs[2]).toEqual(preview.input.pairs[2]);
  click("放弃建议");
  expect(last().ring).toEqual(preview.input);
  expect(last().previews[0].actions).toEqual(["shown", "dismissed"]);
});

test("MA2 direction checks preserve a locked slope and expose a worse neighbouring wall on the same axes", () => {
  const outline = closeRing(
    [
      [-2, -1.8],
      [1, -1.5],
      [1.6, -1],
      [1.8, 1],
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
  expect(button("定位墙段 1–2").textContent).toMatch(/参与规整.*5\.71°.*0\.00°/);
  expect(button("定位墙段 2–3").textContent).toMatch(/牵动邻墙.*39\.81°.*42\.71°/);
  expect(button("定位墙段 3–4").textContent).toMatch(/选区外.*5\.71°.*5\.71°/);
  expect(button("定位墙段 5–6").textContent).toMatch(/已锁定.*38\.66°.*38\.66°/);
  expect(screen.queryByText(/整圈/)).toBeNull();
  const ghost = canvas.querySelector(".pe-overlay")!;
  const ids = (part: string) =>
    [...ghost.querySelectorAll('[data-part="' + part + '"]')].map((mark) =>
      mark.getAttribute("data-pair"),
    );
  expect(ids("wall")).toEqual([0, 1, 5].map((i) => outline.pairs[i].id));
  expect(ids("top")).toEqual(outline.pairs.slice(0, 2).map((p) => p.id));
  expect(ids("bottom")).toEqual(ids("top"));
  const plan = screen.getByTestId("plan").querySelector(".pe-plan-ghost")!;
  expect(plan.querySelectorAll(".pe-stroke")).toHaveLength(3);
  expect(plan.querySelectorAll(".pe-end")).toHaveLength(2);
  expect(plan.querySelector("polygon")).toBeNull();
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
