import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { mockViewport } from "../../tests/viewport.ts";
import type { Space } from "../contracts.ts";
import type { Drawing, Ring } from "../model.ts";
import { addPair, closeRing, setClosure, edgeRef } from "./editing.ts";
import { Editor } from "./Editor.tsx";

const a: Space = {
  kind: "doorway",
  groupId: "g",
  key: "A",
  label: "Kitchen",
  anchor: { u: 0.99, v: 0.45 },
};
const b: Space = { ...a, key: "B", label: "Hall", anchor: { u: 0.1, v: 0.5 } };
const first = closeRing(
  [0.12, 0.38, 0.63, 0.87].reduce<Ring>((r, u) => addPair(r, { u, v: 0.25 }, { u, v: 0.75 }), {
    id: "room-a",
    closed: false,
    pairs: [],
  }),
);
const other = addPair(
  addPair({ id: "room-b", closed: false, pairs: [] }, { u: 0.16, v: 0.3 }, { u: 0.16, v: 0.77 }),
  { u: 0.41, v: 0.29 },
  { u: 0.42, v: 0.73 },
);
const companion = setClosure(other, edgeRef(other, other.pairs[0].id)!, "g", "inferred");
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

mockViewport();

test("DR1/ED1: the same anchor crosses the seam and joint preview does not cancel a half pair", () => {
  const save = setup(a);
  const canvas = screen.getByTestId("panorama");
  fireEvent.load(canvas.querySelector("image")!);
  const anchor = () => canvas.querySelector('[data-space="A"]')!.getAttribute("transform");
  expect(canvas.querySelectorAll('[data-space="A"]')).toHaveLength(1);
  expect(anchor()).toBe("translate(792 180)");
  const point = { pointerId: 1, button: 0, clientX: 300, clientY: 100 };
  fireEvent.pointerDown(canvas, point);
  fireEvent.pointerMove(canvas, { ...point, buttons: 1, clientX: 400 });
  fireEvent.pointerUp(canvas, { ...point, clientX: 400 });
  expect(anchor()).toBe("translate(92 180)");
  fireEvent.click(button("选择第 2 个角"));
  fireEvent.click(button("插入转角"));
  fireEvent.pointerDown(canvas, point);
  fireEvent.pointerUp(canvas, point);
  fireEvent.click(button("联看两室"));
  expect((screen.getByLabelText("封口端点") as HTMLSelectElement).disabled).toBe(true);
  expect(canvas.querySelector(".pe-ghost")).toBeTruthy();
  fireEvent.click(button("取消本对"));
  expect(save).not.toHaveBeenCalled();
});

function setup(space?: Space, readOnly = false, ring = first, peer = companion) {
  const save = vi.fn<(d: Drawing) => void>();
  function Wrapper() {
    const [value, set] = useState<Drawing>({
      ring,
      sequence: 0,
      past: [],
      future: [],
      previews: [],
    });
    return (
      <Editor
        src="test.jpg"
        width={1600}
        height={800}
        lang="zh"
        assist
        value={value}
        space={space}
        readOnly={readOnly}
        companionSpace={b}
        companion={peer}
        onChange={(d) => {
          set(d);
          save(d);
        }}
      />
    );
  }
  render(<Wrapper />);
  return save;
}

test("DR3 门槛工具常驻，前两角确认前不连实体墙，确认后只画虚拟封口", () => {
  const save = setup(a, false, { id: "start", closed: false, pairs: [] });
  const canvas = screen.getByTestId("panorama");
  const plan = screen.getByTestId("plan");
  fireEvent.load(canvas.querySelector("image")!);
  const evidence = screen.getByLabelText("封口依据") as HTMLSelectElement;
  expect(evidence.disabled).toBe(true);
  for (const clientX of [180, 620]) {
    const p = { pointerId: 1, button: 0, clientX };
    fireEvent.pointerDown(canvas, { ...p, clientY: 100 });
    fireEvent.pointerMove(canvas, { ...p, buttons: 1, clientY: 300 });
    fireEvent.pointerUp(canvas, { ...p, clientY: 300 });
  }
  expect(save.mock.lastCall![0].ring.closure).toBeUndefined();
  expect(canvas.querySelector('[data-part="wall"]')).toBeNull();
  expect(plan.querySelector(".pe-stroke")).toBeNull();
  expect(screen.getByLabelText("封口依据")).toBe(evidence);
  expect(evidence.disabled).toBe(false);
  fireEvent.change(evidence, { target: { value: "inferred" } });
  fireEvent.click(button("设为封口"));
  expect(plan.querySelectorAll(".pe-virtual")).toHaveLength(1);
});

test("DR5 极小夹角应显示近似平行，不能按严格平行报告间距", () => {
  const base = setClosure(first, edgeRef(first, first.pairs[0].id)!, "g", "visible");
  const rotated = [0.1201, 0.3801].reduce<Ring>(
    (r, u) => addPair(r, { u, v: 0.25 }, 0.77),
    { id: "near", closed: false, pairs: [] },
  );
  setup(a, true, base, setClosure(rotated, edgeRef(rotated, rotated.pairs[0].id)!, "g", "visible"));
  fireEvent.click(button("联看两室"));
  expect(screen.getByText(/封口夹角/).textContent).toContain("<0.1°");
  expect(screen.getByText(/近似平行/)).toBeTruthy();
  expect(screen.queryByText(/法向间距/)).toBeNull();
});

test("ED3: intersection messages locate both crossing edges, including the last-to-first edge", () => {
  setup();
  fireEvent.click(button("选择第 1 个角"));
  fireEvent.click(button("后移一位"));
  const issue = screen.getByRole("button", { name: /非相邻墙段相交/ });
  expect(issue.textContent).toContain("2–3");
  expect(issue.textContent).toContain("4–1");
  expect(issue.textContent).not.toContain("2–4");
  fireEvent.click(issue);
  expect(screen.getByText("墙段 2–3")).toBeTruthy();
});

test("DR2/DR3: explicit last-to-first boundary is absent from panorama, protected in fit and reversible", () => {
  const save = setup(a);
  const plan = screen.getByTestId("plan");
  const panorama = screen.getByTestId("panorama");
  const from = first.pairs[3].id,
    to = first.pairs[0].id;
  expect(button("曼哈顿规整").disabled).toBe(true);
  expect(panorama.querySelector('[data-space="A"]')).toBeTruthy();
  expect(panorama.querySelector('[data-space="B"]')).toBeTruthy();
  fireEvent.change(screen.getByLabelText("封口端点"), { target: { value: from } });
  fireEvent.change(screen.getByLabelText("封口依据"), { target: { value: "visible" } });
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(button("设为封口"));
  expect(save.mock.calls.at(-1)![0].ring.closure).toEqual({
    groupId: "g",
    from,
    to,
    evidence: "visible",
  });
  expect(panorama.querySelector('[data-part="wall"][data-pair="' + from + '"]')).toBeNull();
  expect(plan.querySelectorAll(".pe-virtual")).toHaveLength(1);
  expect(button("曼哈顿规整").disabled).toBe(false);
  fireEvent.click(button("联看两室"));
  expect(plan.querySelectorAll(".pe-virtual")).toHaveLength(2);
  expect(screen.getByText(/封口夹角.*中点距/)).toBeTruthy();
  expect(plan.querySelectorAll(".pe-jamb-link")).toHaveLength(2);
  expect(screen.getByText(/端点拟配/)).toBeTruthy();
  expect(plan.querySelector(".pe-plan-ghost")).toBeNull();
  expect(panorama.querySelector(".pe-overlay")).toBeNull();
  expect(save).toHaveBeenCalledTimes(1);
  fireEvent.click(button("选择第 1 个角"));
  fireEvent.click(button("删除转角"));
  expect(screen.getByText(/封口已断开/)).toBeTruthy();
  expect(screen.queryByText(/封口夹角/)).toBeNull();
  expect(plan.querySelector(".pe-jamb-link")).toBeNull();
  expect(button("曼哈顿规整").disabled).toBe(true);
  fireEvent.click(button("撤销"));
  expect(save.mock.calls.at(-1)![0].ring.closure?.from).toBe(from);
  expect(plan.querySelectorAll(".pe-virtual")).toHaveLength(2);
});

test("DR2: read-only rooms share a plan without sharing edits, ordinary jobs expose no boundary controls", () => {
  const save = setup(a, true);
  fireEvent.click(button("联看两室"));
  expect(screen.getByTestId("plan").querySelector(".pe-plan-companion")).toBeTruthy();
  expect(screen.queryByLabelText("封口端点")).toBeNull();
  expect(save).not.toHaveBeenCalled();
  cleanup();
  setup();
  expect(screen.queryByLabelText("封口端点")).toBeNull();
  expect(screen.queryByLabelText("联看两室")).toBeNull();
  expect(screen.getByTestId("panorama").querySelector("[data-space]")).toBeNull();
});

test("DR3 锁定门槛的相邻墙只修改可手动锁定的一端", () => {
  const save = setup(a);
  fireEvent.change(screen.getByLabelText("封口端点"), { target: { value: first.pairs[0].id } });
  fireEvent.change(screen.getByLabelText("封口依据"), { target: { value: "visible" } });
  fireEvent.click(button("设为封口"));
  fireEvent.click(button("选择第 2 个角"));
  fireEvent.click(button("锁定墙段"));
  const saved = save.mock.calls.at(-1)![0].ring.pairs;
  expect(saved[1].locked).toBeUndefined();
  expect(saved[2].locked).toBe(true);
  fireEvent.click(button("解锁墙段"));
  expect(save.mock.calls.at(-1)![0].ring.pairs[2].locked).toBe(false);
});
