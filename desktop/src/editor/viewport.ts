import type { Pair, UV } from "../model.ts";
import { delta, wrap } from "../geometry/index.ts";

type Size = { width: number; height: number };
export type View = UV & { zoom: number };
export const FULL: View = { u: 0.5, v: 0.5, zoom: 1 };
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

export function layout({ width, height }: Size, view: View) {
  const w = Math.min(width, 2 * height) * view.zoom;
  const h = w / 2;
  view = focus({ width, height }, view, view.zoom);
  const cx = width / 2,
    cy = height / 2;
  const x = cx - view.u * w,
    y = cy - view.v * h;
  return {
    w,
    h,
    cx,
    cy,
    x,
    y,
    left: Math.max(0, cx - w / 2),
    right: Math.min(width, cx + w / 2),
    view,
  };
}

export type Frame = ReturnType<typeof layout>;

export function toWorld(f: Frame, x: number, y: number, drag = false): UV | null {
  if (!f.w || !f.h) return null;
  if (!drag && (x < f.left || x > f.right || y < f.y || y > f.y + f.h)) return null;
  return { u: wrap((x - f.x) / f.w), v: clamp((y - f.y) / f.h, 0, 1) };
}

export function toScreen(f: Frame, p: UV) {
  return { x: f.cx + delta(f.view.u, p.u) * f.w, y: f.y + p.v * f.h };
}

// Place the 22 × 18 number beside a crowded corner without moving the endpoint.
// Horizontal distances wrap so the same offsets work on both sides of the seam.
export function cornerLabels(pairs: Pair[], w: number, h: number) {
  const placed: { x: number; y: number }[] = [];
  for (const { top } of pairs) {
    const y = top.v * h < 31 ? 21 : -21;
    const x = [0, -20, 20, -40, 40].find((shift) =>
      pairs.every(({ top: other }, j) => {
        const dx = delta(top.u, other.u) * w - shift;
        const dy = (other.v - top.v) * h - y;
        if (Math.abs(dx) < 18 && dy < 16) return false;
        const label = placed[j];
        return !label || Math.abs(dx + label.x) >= 26 || Math.abs(dy + label.y) >= 22;
      }),
    );
    placed.push({ x: x ?? 0, y });
  }
  return placed;
}

// Include the camera at the origin, even when every wall is on one side.
export function planRange(values: number[]) {
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  return { min, span: max - min || 1, center: (min + max) / 2 };
}

// Prefer the outward quadrant, moving text only when a nearby corner or label blocks it.
type Pixel = { x: number; y: number };
export function planLabels(
  points: (Pixel | null)[],
  width: number,
  height: number,
  camera: Pixel,
  other: Pixel[] = [],
) {
  const obstacles = [...points, ...other];
  const placed: Pixel[] = [];
  return points.map((p) => {
    if (!p) return { x: 0, y: 0, leader: false };
    const dx = p.x < width / 2 ? -14 : 14;
    const dy = p.y < height / 2 ? -14 : 14;
    const candidates = [
      [dx, dy],
      [-dx, dy],
      [dx, -dy],
      [-dx, -dy],
      [0, -17],
      [0, 17],
      [-21, 0],
      [21, 0],
    ];
    const fits = ([a, b]: number[]) => {
      const cx = p.x + a,
        cy = p.y + b;
      return (
        cx >= 9 &&
        cx <= width - 9 &&
        cy >= 8 &&
        cy <= height - 8 &&
        Math.hypot(cx - camera.x, cy - camera.y) >= 25 &&
        obstacles.every((q) => !q || Math.abs(q.x - cx) >= 13 || Math.abs(q.y - cy) >= 13) &&
        placed.every((q) => Math.abs(q.x - cx) >= 18 || Math.abs(q.y - cy) >= 16)
      );
    };
    // Connect displaced labels to the corner when nearby slots are occupied.
    const near = candidates.find(fits);
    const [x, y] =
      near ??
      [2, 3].flatMap((k) => candidates.map(([a, b]) => [k * a, k * b])).find(fits) ??
      candidates[0];
    placed.push({ x: p.x + x, y: p.y + y });
    return { x, y: y + 4, leader: !near }; // SVG text uses the baseline.
  });
}

export function focus(size: Size, uv: UV, zoom: number): View {
  const half = Math.min(0.5, size.height / (Math.min(size.width, 2 * size.height) * zoom));
  return { u: wrap(uv.u), v: clamp(uv.v, half, 1 - half), zoom };
}

export function pan(size: Size, view: View, x: number, y: number): View {
  const { w, h, view: bounded } = layout(size, view);
  return focus(size, { u: bounded.u - x / w, v: bounded.v - y / h }, view.zoom);
}

export function zoom(
  size: Size,
  view: View,
  factor: number,
  x = size.width / 2,
  y = size.height / 2,
): View {
  const f = layout(size, view);
  const z = clamp(view.zoom * factor, 1, 24);
  const scale = 1 - view.zoom / z;
  return focus(
    size,
    { u: f.view.u + ((x - f.cx) / f.w) * scale, v: f.view.v + ((y - f.cy) / f.h) * scale },
    z,
  );
}

export function unfold(points: UV[]): UV[] {
  let offset = 0;
  return points.map(({ u, v }, i) => {
    if (i > 0) offset -= Math.floor(u - points[i - 1].u + 0.5);
    return { u: u + offset, v };
  });
}
