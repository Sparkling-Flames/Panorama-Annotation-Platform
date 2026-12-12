import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { Drawing, Ring } from "../model.ts";
import { accept, commit, discard, pending, recordPreview, redo, undo } from "./history.ts";

const ring: Ring = {
  id: "r",
  closed: true,
  pairs: [0.125, 0.375, 0.625, 0.875].map((u, i) => ({
    id: "pair-" + i,
    top: { id: "t" + i, u, v: 0.25, original: { u, v: 0.25 }, source: "click" },
    bottom: {
      id: "b" + i,
      u: u + 0.002,
      v: 0.75,
      original: { u: u + 0.002, v: 0.75 },
      source: "click",
    },
  })),
};
const draft: Drawing = { ring, sequence: 4, past: [], future: [], previews: [] };
const output: Ring = {
  ...ring,
  pairs: ring.pairs.map((p) => ({ ...p, bottom: { ...p.bottom, u: p.top.u, source: "assist" } })),
};
const result = { ring: output, angle: 0.1 };
const show = (d: Drawing, enabled = true) => recordPreview(d, {}, result, "test-engine", enabled);
test("WR1+ED4 saved edits restore identity and support undo and redo after a restart", () => {
  const first = commit(draft, { ...ring, closed: false, pairs: ring.pairs.slice(0, 2) });
  const restored = JSON.parse(JSON.stringify(first));
  const back = undo(restored);
  assert.deepEqual(back.ring, ring);
  assert.deepEqual(redo(back).ring, first.ring);
  assert.equal(undo(draft), draft);
  assert.equal(redo(draft), draft);
  assert.equal(commit(draft, ring), draft);
});
test("MA1 requests and acceptance are blocked when assistance is disabled", () => {
  assert.equal(show(draft, false), draft);
  const active = show(draft);
  assert.equal(accept(active, pending(active)!.id, false), active);
});
test("MA4 accept is one undoable edit; undo and redo preserve exposure and baseline snapshot", () => {
  const shown = show(draft);
  assert.equal(shown.ring, ring);
  const id = pending(shown)!.id;
  const chosen = accept(shown, id, true);
  assert.deepEqual(chosen.ring, output);
  assert.equal(chosen.past.length, 1);
  assert.equal(chosen.sequence, 5);
  assert.equal(accept(chosen, id, true), chosen);
  const before = undo(JSON.parse(JSON.stringify(chosen)));
  assert.deepEqual(before.ring, ring);
  const after = redo(before);
  assert.deepEqual(after.ring, output);
  assert.deepEqual(after.previews[0].input, ring);
  assert.deepEqual(after.previews[0].output, output);
  assert.deepEqual(after.previews[0].actions, ["shown", "accepted", "undone", "redone"]);
  assert.deepEqual(shown.previews[0].actions, ["shown"]);
  assert.equal(after.previews[0].sequence, 4);
  assert.equal(after.previews[0].engine, "test-engine");
});
test("MA4 stale candidates, constraint changes and rejected previews cannot be applied", () => {
  const shown = show(draft);
  const id = pending(shown)!.id;
  const changed = commit(shown, { ...ring, closed: false });
  assert.equal(pending(changed), undefined);
  assert.equal(accept(changed, id, true), changed);
  assert.deepEqual(changed.previews[0].actions, ["shown", "invalidated"]);
  const discarded = discard(shown, "dismissed");
  assert.deepEqual(discarded.previews[0].actions, ["shown", "dismissed"]);
  assert.equal(discarded.ring, ring);
  assert.equal(discarded.sequence, draft.sequence);
  const next = show(discarded);
  assert.equal(next.previews.length, 2);
  assert.equal(accept(next, id, true), next);
  const expired = { ...shown, sequence: shown.sequence + 1 };
  assert.equal(accept(expired, id, true), expired);
  const expiredByConstraint = discard(next, "invalidated");
  assert.equal(pending(expiredByConstraint), undefined);
});
