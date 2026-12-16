import type { UV } from "../model.ts";
import { wrap } from "../geometry/index.ts";
const pi = Math.PI;
const near = 1e-6;
type Ray = { x: number; y: number; z: number };
export function lens(w: number, h: number, u: number, v: number, fov: number) {
  const f = w / (2 * Math.tan((fov * pi) / 360));
  const pitch = (0.5 - v) * pi,
    c = Math.cos(pitch),
    s = Math.sin(pitch);
  function ray(p: UV): Ray {
    const a = (p.u - u) * 2 * pi,
      b = (0.5 - p.v) * pi;
    const right = Math.cos(b) * Math.sin(a),
      front = Math.cos(b) * Math.cos(a),
      up = Math.sin(b);
    return { x: right, y: front * s - up * c, z: front * c + up * s };
  }
  function pixel({ x, y, z }: Ray) {
    return { x: w / 2 + (f * x) / z, y: h / 2 + (f * y) / z };
  }
  return {
    uv(x: number, y: number) {
      const right = (x - w / 2) / f,
        up = (h / 2 - y) / f;
      const front = c - up * s;
      return {
        u: wrap(u + Math.atan2(right, front) / (2 * pi)),
        v: 0.5 - Math.atan2(s + up * c, Math.hypot(right, front)) / pi,
      };
    },
    screen(p: UV) {
      const q = ray(p);
      return q.z > near ? pixel(q) : null;
    },
    path(points: UV[]) {
      let d = "";
      let a: Ray | undefined;
      function append(q: Ray, start: boolean) {
        const { x, y } = pixel(q);
        d += (start ? "M" : "L") + x + " " + y;
      }
      for (const p of points) {
        const b = ray(p);
        const visible = b.z > near;
        // Clip before dividing by z. A hidden endpoint can still have a visible edge.
        if (a && (a.z > near) !== visible) {
          const t = (near - a.z) / (b.z - a.z);
          append({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), z: near }, visible);
        }
        if (visible) append(b, !a);
        a = b;
      }
      return d;
    },
  };
}

export type Lens = ReturnType<typeof lens>;
export function dragEndpoint(
  frame: Lens,
  origin: { x: number; y: number },
  dx: number,
  dy: number,
) {
  return frame.uv(origin.x + dx, origin.y + dy);
}
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
export function paint(
  ctx: CanvasRenderingContext2D,
  frame: Lens,
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  opacity = 0,
  distance?: (index: number) => number | null,
) {
  const { width: W, height: H } = ctx.canvas;
  const out = ctx.createImageData(W, H),
    pixels = out.data;
  for (let y = 0, k = 0; y < H; y++)
    for (let x = 0; x < W; x++, k += 4) {
      const p = frame.uv(x + 0.5, y + 0.5),
        X = p.u * w - 0.5,
        Y = p.v * h - 0.5;
      const x0 = Math.floor(X),
        y0 = Math.floor(Y),
        dx = X - x0,
        dy = Y - y0;
      const a = (x0 + w) % w,
        b = (a + 1) % w,
        c = clamp(y0, 0, h - 1) * w,
        d = clamp(y0 + 1, 0, h - 1) * w;
      const m =
        opacity && distance?.(Math.min(h - 1, Math.floor(p.v * h)) * w + Math.floor(p.u * w));
      for (let j = 0; j < 3; j++) {
        const color =
          (1 - dy) * ((1 - dx) * rgba[(a + c) * 4 + j] + dx * rgba[(b + c) * 4 + j]) +
          dy * ((1 - dx) * rgba[(a + d) * 4 + j] + dx * rgba[(b + d) * 4 + j]);
        const t = m ? Math.min(1, m / 6) : 0;
        pixels[k + j] = m
          ? color * (1 - opacity) + opacity * ([250, 173, 66][j] + t * [-179, -41, 189][j])
          : color;
      }
      pixels[k + 3] = 255;
    }
  ctx.putImageData(out, 0, 0);
}
