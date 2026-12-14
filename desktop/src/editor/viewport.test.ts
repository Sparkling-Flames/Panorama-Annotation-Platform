import { strict as assert } from "node:assert";
import { test } from "node:test";
import { layout, pan, planLabels, toWorld, toScreen, zoom, unfold, FULL } from "./viewport.ts";

const size = { width: 800, height: 500 };
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-8, a + " is not " + b);

test("ED4/RV4/ED7 plan labels stay separate at short walls and camera-side notches", () => {
  const camera = { x: 142, y: 214 };
  for (const points of [
    // A short return whose preferred label sits on the other room's jamb.
    [
      { x: 110, y: 94 },
      { x: 113, y: 97 },
    ],
    [
      { x: 222, y: 113 },
      { x: 229, y: 115 },
    ],
    [
      { x: 208, y: 104 },
      { x: 214, y: 105 },
    ],
    [
      { x: 169, y: 187 },
      { x: 169, y: 194 },
      { x: 188, y: 194 },
    ],
  ]) {
    const jamb = { x: 96, y: 80 };
    const offsets = planLabels(points, 320, 225, camera, [jamb]);
    const labels = offsets.map((d, i) => ({ x: points[i].x + d.x, y: points[i].y + d.y - 4 }));
    for (const label of labels) {
      assert.ok(
        labels.every(
          (p) => p === label || Math.abs(p.x - label.x) >= 18 || Math.abs(p.y - label.y) >= 16,
        ),
      );
      assert.ok(Math.hypot(label.x - camera.x, label.y - camera.y) >= 25);
      assert.ok(
        [...points, jamb].every(
          (p) => Math.abs(p.x - label.x) >= 13 || Math.abs(p.y - label.y) >= 13,
        ),
      );
    }
  }
});

test("ED1 fit the full image without accepting letterboxed clicks, wrap horizontally", () => {
  const box = layout(size, FULL);
  assert.equal(box.w, 800);
  assert.equal(box.h, 400);
  assert.equal(toWorld(box, 200, 30), null);
  assert.deepEqual(toWorld(box, 400, 250), { u: 0.5, v: 0.5 });
  assert.deepEqual(toScreen(box, { u: 0.25, v: 0.5 }), { x: 200, y: 250 });
  const shifted = pan(size, FULL, 400, 75);
  const next = layout(size, shifted);
  near(toWorld(next, 392, 250)!.u, 0.99);
  near(toWorld(next, 408, 250)!.u, 0.01);
});
test("ED1 zoom preserves cursor anchor while searching for a second point", () => {
  const start = toWorld(layout(size, FULL), 670, 352)!;
  const view = zoom(size, FULL, 2, 670, 352);
  const target = toScreen(layout(size, view), start);
  near(target.x, 670);
  near(target.y, 352);
  const large = pan(size, view, 0, 5000);
  assert.equal(toWorld(layout(size, large), 400, 0)!.v, 0);
});
test("ED1 viewport stays on the photo when focusing an endpoint or enlarging the auxiliary pane", () => {
  const nearTop = layout(size, { u: 0.1, v: 0.01, zoom: 2 });
  near(nearTop.y, 0);
  const narrow = layout({ width: 300, height: 500 }, { u: 0.9, v: 0.8, zoom: 2 });
  near(narrow.y, 100);
});
test("ED2 unwrap pair and wall paths along the short arc through either side of seam", () => {
  const full = layout({ width: 800, height: 400 }, FULL);
  const dragged = toWorld(full, -1e-16, 200, true)!;
  assert.ok(dragged.u >= 0 && dragged.u < 1);
  const a = unfold([
    { u: 0.99, v: 0.3 },
    { u: 0.01, v: 0.7 },
  ]);
  near(a[1].u - a[0].u, 0.02);
  const b = unfold([
    { u: 0.01, v: 0.4 },
    { u: 0.98, v: 0.5 },
    { u: 0.96, v: 0.7 },
  ]);
  near(b[2].u - b[0].u, -0.05);
});
