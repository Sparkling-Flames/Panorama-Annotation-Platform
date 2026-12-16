import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { mockViewport } from "../../tests/viewport.ts";
import { Perspective } from "./Perspective.tsx";
import { drawingSurfaces, surfaces } from "./projections.ts";
import { addPair } from "./editing.ts";
import { spaceRows } from "../../tests/rows.ts";

mockViewport(200);

beforeEach(() => {
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 2;
      naturalHeight = 1;
      onload?: () => void;
      set src(_: string) {
        this.onload?.();
      }
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    canvas: { width: 2, height: 1 },
    drawImage: vi.fn(),
    getImageData: () => ({
      width: 2,
      height: 1,
      data: new Uint8ClampedArray([0, 0, 0, 255, 64, 2, 0, 255]),
    }),
    createImageData: () => ({ data: new Uint8ClampedArray(8) }),
    putImageData: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
});

function controls() {
  return {
    lang: "zh" as const,
    src: "photo",
    selection: null,
    sameX: false,
    onSelect: vi.fn(),
    onDragging: vi.fn(),
    field: vi.fn(),
  };
}

test("ED8 聚焦墙脚时保留可见竖线，隐藏视野后方的墙顶", () => {
  const room = surfaces(addPair({ id: "r", closed: false, pairs: [] }, { u: 0.5, v: 0.25 }, 0.75));
  const selection = { id: room.ring.pairs[0].id, part: "bottom" } as const;
  render(<Perspective {...controls()} room={room} selection={selection} />);
  const svg = screen.getByLabelText("局部透视");
  expect(svg.querySelectorAll("circle")).toHaveLength(1);
  const d = svg.querySelector("path")!.getAttribute("d")!;
  expect(d).toContain("L");
  const [x1, y1, x2, y2] = d.slice(1).split(/[L ]/).map(Number);
  expect(x1).toBeCloseTo(100);
  expect(x2).toBeCloseTo(100);
  expect(y1).toBeLessThanOrEqual(0);
  expect(y2).toBeCloseTo(50);
});

test("DR3 透视拖动门框端点时，未确认的门槛仍不连墙", () => {
  const space = spaceRows("A", "doorway", [0.2, 0.4])[0].task.space!;
  const first = addPair({ id: "a", closed: false, pairs: [] }, { u: 0.475, v: 0.45 }, 0.55);
  const room = drawingSurfaces(addPair(first, { u: 0.525, v: 0.45 }, 0.55), space);
  const move = vi.fn();
  render(<Perspective {...controls()} room={room} anchors={[space]} move={move} />);
  const svg = screen.getByLabelText("局部透视");
  svg.setPointerCapture = vi.fn();
  const point = svg.querySelector("circle")!;
  const clientX = Number(point.getAttribute("cx")),
    clientY = Number(point.getAttribute("cy"));
  const drag = { isPrimary: true, pointerId: 1, button: 0, clientX, clientY };
  fireEvent.pointerDown(svg, drag);
  fireEvent.pointerMove(svg, { ...drag, clientX: clientX + 5 });
  expect(point.getAttribute("cx")).not.toBe(String(clientX));
  expect(svg.querySelector("path")!.getAttribute("d")!.match(/M/g)).toHaveLength(2);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(move).not.toHaveBeenCalled();
});

test("ED9 warns beside the surface reading only while depth is shown", () => {
  const room = surfaces({ id: "room", closed: false, pairs: [] });
  render(<Perspective {...controls()} room={room} depth="depth" />);
  const toggle = screen.getByLabelText("深度参考");
  const output = screen.getByRole("status");
  expect(output.textContent).not.toContain("门洞");
  fireEvent.click(toggle);
  expect(output.textContent).toContain("1.13 m");
  expect(output.textContent).toContain("门洞");
  fireEvent.click(toggle);
  expect(output.textContent).not.toContain("门洞");
});
