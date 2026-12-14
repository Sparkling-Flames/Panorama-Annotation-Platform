import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { mockViewport } from "../../tests/viewport.ts";
import { Perspective } from "./Perspective.tsx";
import { surfaces } from "./projections.ts";

mockViewport(20);

test("ED9 warns beside the surface reading only while depth is shown", () => {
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
  render(
    <Perspective
      lang="zh"
      src="photo"
      depth="depth"
      room={surfaces({ id: "room", closed: false, pairs: [] })}
      selection={null}
      sameX={false}
      onSelect={vi.fn()}
      onDragging={vi.fn()}
      field={vi.fn()}
    />,
  );
  const toggle = screen.getByLabelText("深度参考");
  const output = screen.getByRole("status");
  expect(output.textContent).not.toContain("门洞");
  fireEvent.click(toggle);
  expect(output.textContent).toContain("1.13 m");
  expect(output.textContent).toContain("门洞");
  fireEvent.click(toggle);
  expect(output.textContent).not.toContain("门洞");
});
