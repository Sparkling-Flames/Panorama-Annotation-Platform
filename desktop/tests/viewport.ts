import { afterEach, beforeEach, vi } from "vitest";

// jsdom has no layout. The editor reads this rectangle when it mounts.
export function mockViewport(width = 800) {
  beforeEach(() => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, width, width / 2),
    );
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
}
