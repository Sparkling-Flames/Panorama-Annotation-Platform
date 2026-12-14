import test from "node:test";
import assert from "node:assert/strict";
import { lens, dragEndpoint } from "./lens.ts";
import { delta } from "../geometry/index.ts";
test("ED8 endpoint offset is preserved at zoom, even across the seam", () => {
  const f = lens(500, 400, 0.999, 0.265, 36);
  const p = { u: 0.997, v: 0.27 };
  const q = f.screen(p)!;
  const dest = dragEndpoint(f, q, 25, -5);
  const after = f.screen(dest)!;
  assert.ok(
    dest.u < 0.1 && Math.abs(after.x - q.x - 25) < 1e-6 && Math.abs(after.y - q.y + 5) < 1e-6,
  );
  const vertical = lens(640, 300, 0.15, 0.001, 90);
  const ray = vertical.uv(190, 111);
  assert.ok(Math.abs(vertical.screen(ray)!.x - 190) < 1e-6);
  assert.equal(vertical.screen({ u: 0.65, v: 0.999 }), null);
  assert.ok(Math.abs(delta(f.uv(q.x, q.y).u, p.u)) < 1e-9);
});
