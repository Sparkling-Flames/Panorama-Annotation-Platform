import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { mockViewport } from "../../tests/viewport.ts";
import type { Job } from "../contracts.ts";
import type { Ring } from "../model.ts";
import { addPair, closeRing } from "../editor/editing.ts";
import { ReferenceEditor } from "./ReferenceEditor.tsx";
import { measuredRoom } from "../../tests/editor.tsx";

const job: Job = {
  id: "assignment",
  taskId: "asset-A",
  target: "Kitchen",
  space: {
    kind: "doorway",
    key: "A",
    groupId: "door",
    label: "Kitchen",
    anchor: { u: 0.3, v: 0.5 },
  },
  media: { id: "asset", file: "p.jpg", mime: "image/jpeg", width: 1600, height: 800, bytes: 100 },
  purpose: "trial",
  assist: true,
  instruction: "",
};
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
mockViewport();

test("RV14 专家在纯手工组的共识副本规整、调高并独立撤销", () => {
  const source = structuredClone(measuredRoom);
  source.id = "consensus";
  for (const pair of source.pairs) pair.top.source = pair.bottom.source = "consensus";
  const original = structuredClone(source);
  const apply = vi.fn();
  render(
    <ReferenceEditor
      lang="zh"
      job={{ ...job, space: undefined, assist: false }}
      value={source}
      allowFit
      onChange={apply}
      onCancel={vi.fn()}
    />,
  );
  fireEvent.load(screen.getByTestId("panorama").querySelector("image")!);
  const click = (name: string) => fireEvent.click(button(name));
  click("整圈拉直预览");
  expect(button("使用此轮廓").disabled).toBe(true);
  click("采用建议");
  click("统一层高");
  click("采用层高");
  click("撤销");
  click("使用此轮廓");
  const [ring, drawing] = apply.mock.calls[0];
  expect(drawing.previews[1].actions.at(-1)).toBe("undone");
  expect(ring).toEqual(drawing.previews[0].output);
  expect(source).toEqual(original);
});

test("RV5: expert edits stay in a copy until a closed, confirmed outline with no half pair is used", () => {
  const original = closeRing(
    [0.125, 0.375, 0.625, 0.875].reduce<Ring>(
      (r, u) => addPair(r, { u, v: 0.25 }, { u, v: 0.75 }),
      { id: "consensus", pairs: [], closed: false },
    ),
  );
  for (const p of original.pairs) p.top.source = p.bottom.source = "consensus";
  const copy = structuredClone(original);
  const onChange = vi.fn<(next: Ring) => void>();
  const onCancel = vi.fn();
  render(
    <ReferenceEditor
      lang="zh"
      job={job}
      value={original}
      onChange={onChange}
      onCancel={onCancel}
    />,
  );
  const use = button("使用此轮廓");
  expect(use.disabled).toBe(true);
  expect(screen.queryByLabelText("曼哈顿规整")).toBeNull();
  const evidence = screen.getByLabelText("封口依据") as HTMLSelectElement;
  expect(Array.from(evidence.options, (o) => o.value)).toEqual(["", "visible", "inferred"]);
  expect(button("设为封口").disabled).toBe(true);
  fireEvent.change(evidence, { target: { value: "inferred" } });
  fireEvent.click(button("设为封口"));
  expect(use.disabled).toBe(false);
  fireEvent.change(screen.getByLabelText("封口依据"), { target: { value: "visible" } });
  fireEvent.click(button("更新封口"));
  expect(use.disabled).toBe(false);
  fireEvent.click(button("重新打开"));
  expect(use.disabled).toBe(true);
  fireEvent.click(button("撤销"));
  const canvas = screen.getByTestId("panorama");
  fireEvent.load(canvas.querySelector("image")!);
  fireEvent.click(button("选择第 3 个角"));
  fireEvent.keyDown(canvas, { key: "ArrowLeft" });
  fireEvent.click(button("插入转角"));
  const point = { pointerId: 1, button: 0, clientX: 450, clientY: 120 };
  fireEvent.pointerDown(canvas, point);
  fireEvent.pointerUp(canvas, point);
  expect(use.disabled).toBe(true);
  fireEvent.click(button("取消本对"));
  expect(use.disabled).toBe(false);
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(use);
  expect(onChange).toHaveBeenCalledTimes(1);
  const result = onChange.mock.calls[0][0];
  expect(result.closure?.evidence).toBe("visible");
  expect(result.pairs[2].bottom.source).toBe("manual");
  expect(result.pairs[2].top.source).toBe("consensus");
  expect(original).toEqual(copy);
  expect(onCancel).not.toHaveBeenCalled();
});

test("RV5: cancelling discards local edits without returning an outline", () => {
  const original = addPair(
    { id: "one", closed: false, pairs: [] },
    { u: 0.25, v: 0.2 },
    { u: 0.25, v: 0.8 },
  );
  const onChange = vi.fn(),
    onCancel = vi.fn();
  render(
    <ReferenceEditor
      lang="zh"
      job={job}
      value={original}
      onChange={onChange}
      onCancel={onCancel}
    />,
  );
  fireEvent.click(button("选择第 1 个角"));
  fireEvent.click(button("删除转角"));
  fireEvent.click(button("取消编辑"));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onChange).not.toHaveBeenCalled();
  expect(original.pairs).toHaveLength(1);
});
