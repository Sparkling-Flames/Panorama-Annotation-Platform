import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { Ring } from "../model.ts";
import { commit, undo } from "../core/history.ts";
import { hasEdge, isVirtual, protectedPair } from "../geometry/index.ts";
import { surfaces } from "./projections.ts";
import {
  addPair,
  closeRing,
  deletePair,
  edgeRef,
  insertPair,
  isCurrent,
  openRing,
  movePair,
  movePairTo,
  nudge,
  reposition,
  setClosure,
  setStart,
  toggleGap,
  toggleLock,
} from "./editing.ts";

const blank: Ring = { id: "room", closed: false, pairs: [] };
const add = (r: Ring, u: number, gap = false) =>
  addPair(r, { u, v: 0.3 }, { u: (u + 0.02) % 1, v: 0.7 }, gap);
const triangle = add(add(add(blank, 0.99), 0.2), 0.6);
const ids = (r: Ring) => r.pairs.map((p) => p.id);
const connected = (r: Ring) => r.pairs.filter((p) => !p.gapAfter).length;

test("ED3 rotating the corner strip keeps the same missing wall", () => {
  const ring = add(triangle, 0.7);
  const [a, b, , d] = ids(ring);
  const open = toggleGap(closeRing(ring), d);
  assert.deepEqual(movePairTo(open, a, 3), setStart(open, b));
  assert.deepEqual(movePairTo(open, d, 0), setStart(open, d));
});

test("DR3/ED4 moving past both ends keeps the doorway intact", () => {
  const ring = closeRing(add(add(triangle, 0.7), 0.8));
  const [a, b, c, d, e] = ids(ring);
  const r = setClosure(ring, edgeRef(ring, b)!, "door", "visible");
  const moved = movePairTo(r, a, 2);
  assert.deepEqual(ids(moved), [b, c, a, d, e]);
  assert.deepEqual(moved.closure, r.closure);
  assert.ok(moved.closed);
  const open = openRing(r);
  const rotated = movePairTo(open, e, 0);
  assert.deepEqual(rotated, setStart(open, e));
  const acrossSeam = setClosure(add(triangle, 0.7), edgeRef(triangle, a)!, "door", "visible");
  assert.deepEqual(movePairTo(acrossSeam, a, 3), setStart(acrossSeam, b));
});

test("DR3/ED4: reversing a triangle keeps the opening, its walls and any existing gap", () => {
  const [a, b, c] = ids(triangle);
  const r = setClosure(closeRing(triangle), edgeRef(triangle, a)!, "door", "inferred");
  const reversed = movePair(r, a, 1);
  assert.deepEqual(ids(reversed), [b, a, c]);
  assert.deepEqual(reversed.closure, { groupId: "door", from: b, to: a, evidence: "inferred" });
  assert.ok(reversed.closed && isVirtual(reversed, 0));
  assert.deepEqual(
    surfaces(reversed).walls.map((wall) => wall.id),
    [a, c],
  );
  assert.deepEqual(movePair(reversed, b, 1), r);

  // B–C was missing. After swapping B and C the opening B–A wraps the seam.
  const partial = movePair(toggleGap(r, b), b, 1);
  assert.deepEqual(ids(partial), [a, c, b]);
  assert.ok(!partial.closed && isVirtual(partial, 2));
  assert.equal(hasEdge(partial, 1), false);
  assert.deepEqual(
    surfaces(partial).walls.map((wall) => wall.id),
    [a],
  );
});

test("DR3/ED4: reversing the opening in a quadrilateral leaves new neighbors unconnected", () => {
  const r = closeRing(add(triangle, 0.8));
  const [a, b, c, d] = ids(r);
  const next = movePair(setClosure(r, edgeRef(r, a)!, "door", "visible"), b, -1);
  assert.deepEqual(ids(next), [b, a, c, d]);
  assert.ok(!next.closed && isVirtual(next, 0));
  assert.deepEqual(
    surfaces(next).walls.map((wall) => wall.id),
    [c],
  );
});

test("DR3/ED4: breaking a virtual edge leaves no dangling references or invented walls; undo restores it", () => {
  const r = closeRing(add(triangle, 0.8));
  const [a, b, c, d] = ids(r);
  r.closure = { groupId: "door", from: d, to: a, evidence: "visible" };
  const original = { ring: r, sequence: 0, past: [], future: [], previews: [] };
  assert.ok(isVirtual(setStart(r, c), 1));
  assert.ok(protectedPair(r, a) && protectedPair(r, d) && !protectedPair(r, b));
  assert.ok(protectedPair(toggleLock(r, [b]), b));
  const split = insertPair(r, edgeRef(r, d)!, { u: 0.85, v: 0.25 }, { u: 0.85, v: 0.75 });
  // Swapping A and B breaks D~A. The surviving walls are B–A (reversed) and C–D.
  const swapped = movePair(r, a, 1);
  assert.equal(swapped.closure, undefined);
  assert.equal(swapped.closed, false);
  assert.deepEqual(ids(swapped), [b, a, c, d]);
  assert.deepEqual(
    surfaces(swapped).walls.map((w) => w.id),
    [b, c],
  );
  assert.deepEqual(undo(commit(original, swapped)).ring, r);
  for (const next of [deletePair(r, a), deletePair(r, d), split, openRing(r), toggleGap(r, d)]) {
    assert.equal(next.closure, undefined);
    assert.equal(next.closed, false);
    for (const p of next.pairs) {
      if (!p.gapAfter) assert.deepEqual(edgeRef(next, p.id), edgeRef(r, p.id));
    }
    assert.deepEqual(undo(commit(original, next)).ring, r);
  }
  assert.equal(split.pairs[3].gapAfter, true);
  assert.equal(split.pairs[4].gapAfter, true);
});

test("DR3: a last-to-first closure leaves an internal gap open; a two-corner closure survives appending", () => {
  const ab = add(add(blank, 0.1), 0.26);
  const [a, b] = ids(ab);
  const first = setClosure(ab, edgeRef(ab, a)!, "door", "inferred");
  assert.equal(first.closed, false);
  assert.deepEqual(first.closure, { groupId: "door", from: a, to: b, evidence: "inferred" });
  assert.ok(isVirtual(add(first, 0.6), 0));
  const broken = add(add(ab, 0.55, true), 0.8);
  const last = broken.pairs[3].id;
  const room = setClosure(broken, edgeRef(broken, last)!, "door", "inferred");
  assert.equal(room.closed, false);
  assert.ok(isVirtual(room, 3));
  assert.equal(room.pairs[1].gapAfter, true);
  assert.equal(surfaces(room).faces.length, 0);
  assert.equal(surfaces(room).walls.length, 2);
  const fixed = setClosure(room, edgeRef(room, last)!, "door", "visible");
  assert.equal(fixed.closure?.evidence, "visible");
  assert.equal(toggleGap(fixed, b).closed, true);
  assert.equal(setClosure(fixed, { ring: "other", first: a, second: b }, "door", "visible"), fixed);
  const replacement = setClosure(fixed, edgeRef(fixed, a)!, "door", "inferred");
  assert.equal(replacement.pairs[3].gapAfter, true);
  assert.equal(replacement.pairs[1].gapAfter, true);
  assert.ok(isVirtual(replacement, 0));
});

test("DR3/ED4: changing the start of an open ring preserves an implicit last gap and its virtual edge", () => {
  const r = add(triangle, 0.8);
  const [a, b, c, d] = ids(r);
  r.closure = { groupId: "door", from: a, to: b, evidence: "visible" };
  delete r.pairs[3].gapAfter;
  assert.equal(hasEdge(r, 3), false);
  const shifted = setStart(r, b);
  assert.ok(isVirtual(shifted, 3));
  assert.equal(hasEdge(shifted, 2), false);
  assert.equal(hasEdge(toggleGap(r, c), 3), false);
  assert.equal(toggleGap(r, d).closed, true);
  const split = insertPair(r, edgeRef(r, d)!, { u: 0.89, v: 0.2 }, { u: 0.89, v: 0.7 });
  assert.equal(hasEdge(split, 3), false);
  assert.equal(hasEdge(split, 4), false);
});

test("ED1/ED2/ED3 one ordered pair per edit, explicitly closed only; the seam is not an ordering key", () => {
  assert.deepEqual(
    triangle.pairs.map((p) => p.top.u),
    [0.99, 0.2, 0.6],
  );
  assert.ok(Math.abs(triangle.pairs[0].bottom.u - 0.01) < 1e-10);
  assert.deepEqual(triangle.pairs[0].top.original, { u: 0.99, v: 0.3 });
  assert.equal(new Set(triangle.pairs.flatMap((p) => [p.id, p.top.id, p.bottom.id])).size, 9);
  assert.equal(connected(triangle), 2);
  assert.equal(triangle.closed, false);
  assert.equal(closeRing(add(blank, 0.1)).closed, false);
  const closed = closeRing(triangle);
  assert.equal(connected(closed), 3);
  assert.equal(closed.closed, true);
  assert.deepEqual(openRing(closed), triangle);
  assert.equal(add(closed, 0.9), closed);
});
test("ED3 explicit breaks survive appending, splitting, partial closure and deletion", () => {
  const ab = add(add(blank, 0.12), 0.26);
  const twoPieces = add(add(ab, 0.52, true), 0.8);
  assert.equal(connected(twoPieces), 2);
  const [a, b, c, d] = ids(twoPieces);
  assert.equal(twoPieces.pairs[1].gapAfter, true);
  const seamClosed = closeRing(twoPieces);
  assert.equal(seamClosed.closed, false);
  assert.equal(connected(seamClosed), 3);
  const inserted = insertPair(
    twoPieces,
    edgeRef(twoPieces, b)!,
    { u: 0.42, v: 0.3 },
    { u: 0.44, v: 0.7 },
  );
  assert.equal(connected(inserted), 2);
  assert.equal(inserted.pairs[1].gapAfter, true);
  assert.equal(inserted.pairs[2].gapAfter, true);
  const removed = deletePair(twoPieces, b);
  assert.deepEqual(ids(removed), [a, c, d]);
  assert.equal(removed.pairs[0].gapAfter, true);
  const filled = toggleGap(twoPieces, b);
  assert.equal(filled.closed, false);
  assert.equal(closeRing(filled).closed, true);
});
test("ED3 deleting a corner leaves one open edge only when the two ends were connected", () => {
  const [a, b, c] = ids(triangle);
  const aToB = toggleGap(triangle, b);
  const cToAToB = closeRing(aToB);
  const cToA = toggleGap(cToAToB, a);
  for (const [drawing, expected] of [
    [cToAToB, 1], // C–A already exists, B–C was never drawn.
    [cToA, 1], // Only C–A exists.
    [triangle, 1], // A–B–C can be shortened to A–C without closing it.
    [closeRing(triangle), 1],
    [aToB, 0], // C is isolated.
  ] as const) {
    for (const first of [a, b, c]) {
      const result = deletePair(setStart(drawing, first), b);
      assert.equal(connected(result), expected);
      assert.equal(result.closed, false);
      assert.equal(result.pairs[1].gapAfter, true);
      assert.deepEqual(new Set(ids(result)), new Set([a, c]));
    }
  }
});
test("ED3/ED4 swapping across a hidden gap never invents connections across that gap", () => {
  const ab = add(add(blank, 0.1), 0.3);
  const r = add(add(ab, 0.48, true), 0.83);
  const [a, b, c, d] = ids(r);
  const next = movePair(r, b, 1);
  assert.deepEqual(ids(next), [a, c, b, d]);
  assert.equal(next.pairs[0].gapAfter, true);
  assert.equal(next.pairs[2].gapAfter, true);
});
test("ED4 edge identity binds both ends and the ring, including the final edge", () => {
  const r = closeRing(triangle);
  const [a, b, c] = ids(r);
  const ref = edgeRef(r, c)!;
  assert.equal(isCurrent({ ...r, id: "different" }, ref), false);
  const split = insertPair(r, ref, { u: 0.8, v: 0.1 }, { u: 0.82, v: 0.82 });
  assert.equal(isCurrent(split, ref), false);
  assert.equal(split.pairs.length, 4);
  assert.equal(split.closed, true);
  assert.deepEqual(ids(split).slice(0, 3), [a, b, c]);
  assert.equal(insertPair(split, ref, { u: 0.1, v: 0.2 }, { u: 0.1, v: 0.8 }), split);
  const moved = movePair(r, c, -1);
  assert.deepEqual(ids(moved), [a, c, b]);
  assert.equal(isCurrent(moved, ref), false);
  const shifted = setStart(r, c);
  assert.deepEqual(ids(shifted), [c, a, b]);
  assert.equal(isCurrent(shifted, ref), true);
  assert.equal(deletePair(r, a).closed, false);
});
test("ED4 normalized pixel nudge and drag affect a single endpoint, preserve its original click", () => {
  const [a] = ids(triangle);
  const orig = triangle.pairs[0].top;
  const next = nudge(orig, "ArrowRight", true, 1000, 500)!;
  assert.ok(Math.abs(next.u) < 1e-10);
  const up = nudge(orig, "ArrowUp", false, 1000, 500)!;
  assert.equal(up.v, 0.298);
  const after = reposition(triangle, a, "top", next);
  assert.equal(after.pairs[0].top.source, "manual");
  assert.deepEqual(after.pairs[0].top.original, { u: 0.99, v: 0.3 });
  assert.equal(after.pairs[0].bottom, triangle.pairs[0].bottom);
  assert.equal(reposition(triangle, a, "top", orig), triangle);
  assert.equal(nudge(orig, "Escape", false, 1000, 500), null);
  const almostOnePixel = { u: 1 / 8192 - 1e-19, v: 0.7 };
  const seam = nudge(almostOnePixel, "ArrowLeft", false, 8192, 4096)!;
  assert.ok(seam.u >= 0 && seam.u < 1, "round-off must never produce the excluded u=1");
});
test("MA3 users can lock one corner or both ends of an oblique wall", () => {
  const r = closeRing(triangle);
  const [a, , c] = ids(r);
  const locked = toggleLock(r, [c, a]);
  assert.deepEqual(
    locked.pairs.map((p) => !!p.locked),
    [true, false, true],
  );
  assert.deepEqual(
    toggleLock(locked, [c, a]).pairs.map((p) => !!p.locked),
    [false, false, false],
  );
});
