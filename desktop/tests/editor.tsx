import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { vi } from "vitest";
import type { Drawing, Ring } from "../src/model.ts";
import { Editor } from "../src/editor/Editor.tsx";
import { addPair, closeRing } from "../src/editor/editing.ts";
import { updateBaselines } from "../src/geometry/index.ts";

export const blank: Ring = { id: "room", closed: false, pairs: [] };
export const room = closeRing(
  [0.123, 0.381, 0.623, 0.87].reduce<Ring>(
    (r, u) => addPair(r, { u, v: 0.26 }, { u: u + 0.002, v: 0.76 }),
    blank,
  ),
);

export const measuredRoom = closeRing(
  [
    [101, 190, 310],
    [408, 191, 309],
    [612, 191, 309],
    [922, 191, 310],
  ].reduce((r, [u, t, b]) => addPair(r, { u: u / 1024, v: t / 512 }, b / 512), blank),
);

export function harness(ring = blank, assist = false, readOnly = false, loaded = true) {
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
export const button = (name: string) => screen.getByRole("button", { name });
export const click = (name: string) => fireEvent.click(button(name));
export function pointer(canvas: Element, x: number, y: number) {
  fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: x, clientY: y });
  fireEvent.pointerUp(canvas, { pointerId: 1, button: 0, clientX: x, clientY: y });
}
