import assert from "node:assert/strict";
import { test } from "node:test";
import { row } from "../../tests/rows.ts";
import { compare } from "../../src/consensus/index.ts";
import { accept, recordPreview, undo, redo } from "../../src/core/history.ts";
import { reposition } from "../../src/editor/editing.ts";
import { fit, ENGINE_VERSION } from "../../src/geometry/index.ts";
import type { Drawing, Ring } from "../../src/model.ts";
import { assisted, evidence, manualPair } from "./evidence.ts";

function accepted(input: Ring): Drawing {
  const d: Drawing = { ring: input, sequence: 0, previews: [], past: [], future: [] };
  const result = fit(input, { method: "straighten" });
  assert.ok(result.ok);
  const s = recordPreview(d, { method: "straighten" }, result, ENGINE_VERSION, true);
  return accept(s, s.previews[0].id, true);
}

function observations() {
  const r = row("A").selected!.revision.ring;
  return reposition(r, "p1", "bottom", { u: 0.25, v: 0.753 });
}

test("AE1 manual and X-lock never activate, using the normal first submission does not mutate it", () => {
  const rows = ["a", "b", "c"].map((p) => row(p));
  const rev = rows[0].selected!.revision;
  rev.ring = reposition(rev.ring, "p0", "top", { u: 0.9999, v: 0.251 }, true);
  const saved = structuredClone(rows);
  const baseline = compare(rows, "room");
  const e = evidence(baseline, rows);
  assert.equal(e.reason, "manual");
  assert.deepEqual(rows, saved);
  assert.deepEqual(baseline, compare(rows, "room"));
});

test("AE1 undo is not retained; redo restores one vote and a same-pair hand edit", () => {
  const rows = ["a", "b", "c"].map((p) => row(p));
  rows.forEach((r) => (r.task.assist = true));
  const input = observations(),
    draft = accepted(input);
  const rev = rows[0].selected!.revision;
  const set = (d: Drawing) => {
    rev.ring = d.ring;
    rev.previews = d.previews;
  };
  set(undo(draft));
  const old = compare(rows, "room");
  assert.equal(old.inputs[0].accepted, true);
  assert.equal(evidence(old, rows).reason, "no-retained");
  set(redo(undo(draft)));
  const now = compare(rows, "room");
  const e = evidence(now, rows);
  assert.equal(e.reason, null);
  assert.equal(e.retained, 1);
  // Selected groups survive even when no sequence covers every group.
  const unordered = { ...now, order: [], walls: [], ring: undefined };
  assert.equal(evidence(unordered, rows).retained, 1);
  assert.equal(evidence(unordered, rows).reason, "no-ring");
  assert.deepEqual(
    e.corners.map((c) => c.length),
    [3, 3, 3, 3],
  );
  const pair = draft.ring.pairs.find(assisted)!;
  assert.deepEqual(
    manualPair(pair, rev.previews),
    input.pairs.find((p) => p.id === pair.id),
  );
  assert.equal(manualPair(pair, []), null);
  assert.deepEqual(manualPair(pair, undo(draft).previews), null);
});

test("AE1 an accepted pair mixed with a new hand edit is never a fabricated earlier pair", () => {
  const d = accepted(observations());
  const a = d.ring.pairs.find(assisted)!;
  const changed = reposition(d.ring, a.id, "top", { u: (a.top.u + 0.001) % 1, v: a.top.v + 0.001 });
  const pair = changed.pairs.find((p) => p.id === a.id)!;
  assert.equal(manualPair(pair, d.previews), null);
  const next = accepted(changed);
  assert.equal(
    manualPair(
      next.ring.pairs.find((p) => p.id === a.id)!,
      [...d.previews, ...next.previews],
    ),
    null,
  );
});

test("AE1 a later preview never turns an existing accepted projection into a new hand observation", () => {
  const input = observations(),
    d = accepted(input);
  const a = d.ring.pairs.find(assisted)!;
  const other = d.ring.pairs.find((p) => p.id !== a.id)!;
  const changed = reposition(d.ring, other.id, "bottom", {
    u: other.bottom.u,
    v: other.bottom.v + 0.003,
  });
  const next = accepted(changed);
  assert.deepEqual(
    manualPair(
      next.ring.pairs.find((p) => p.id === a.id)!,
      [...d.previews, ...next.previews],
    ),
    input.pairs.find((p) => p.id === a.id),
  );
});
