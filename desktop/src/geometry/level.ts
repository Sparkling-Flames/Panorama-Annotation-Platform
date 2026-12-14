import type { Preview, Ring } from "../model.ts";
import { wallDeviation } from "./axes.ts";
import { adjust } from "./fit.ts";
import { project, unproject } from "./projection.ts";
import { validateRing } from "./validation.ts";
import { median } from "../core/statistics.ts";

export function orthogonal(ring: Ring, angle: number) {
  if (!ring.closed || ring.closure || ring.pairs.some((p) => p.locked) || validateRing(ring).length)
    return false;
  const points = ring.pairs.map((p) => project(p)!);
  return points.every((p, i) => wallDeviation(p, points[(i + 1) % points.length], angle) < 1e-7);
}

export function whole(preview: Preview) {
  const { options, angle, output } = preview;
  return (
    !!options.method &&
    !options.edges &&
    !options.peer &&
    !options.keep &&
    options.method !== "right" &&
    orthogonal(output, angle)
  );
}

export function medianHeight(ring: Ring) {
  return median(ring.pairs.map((p) => project(p)!.h));
}

// Always derive the ceiling from the same fitted floor, never from the last slider tick.
export function ceiling(ring: Ring, height: number): Ring {
  return {
    ...ring,
    pairs: ring.pairs.map((p) => {
      const { x, z } = project(p)!;
      const { v } = unproject(x, z, height).top;
      return { ...p, top: adjust(p.top, { u: p.top.u, v }) };
    }),
  };
}
