import assert from "node:assert/strict";
import { test } from "node:test";
import { row } from "../../tests/rows.ts";
import { accept, discard, recordPreview, undo, redo } from "../../src/core/history.ts";
import { deletePair, edgeRef, insertPair, reposition } from "../../src/editor/editing.ts";
import { fit, ENGINE_VERSION } from "../../src/geometry/index.ts";
import { compare } from "../../src/consensus/index.ts";
import type { Drawing } from "../../src/model.ts";
import { assisted } from "./evidence.ts";
import { matchingInputs, reassign, runVotes, correspondence, singleSwitches } from "./votes.ts";

function suggestion() {
  const ring = reposition(row("A").selected!.revision.ring, "p1", "bottom", { u: 0.25, v: 0.753 });
  const empty: Drawing = { ring, sequence: 0, previews: [], past: [], future: [] };
  const result = fit(ring, { method: "straighten" });
  assert.ok(result.ok);
  return recordPreview(empty, { method: "straighten" }, result, ENGINE_VERSION, true);
}

function task(person: string, d?: Drawing) {
  const r = row(person);
  r.task.assist = true;
  const v = r.selected!.revision;
  if (d) {
    v.ring = d.ring;
    v.previews = d.previews;
  }
  return r;
}

test("AE1 optional-tool teams include nonusers, dismissal, undo, redo and subsequent hand edits", () => {
  const preview = suggestion();
  const adopted = accept(preview, preview.previews[0].id, true);
  const restored = redo(undo(adopted));
  const edited = structuredClone(adopted);
  const moved = edited.ring.pairs.find(assisted)!;
  edited.ring = reposition(edited.ring, moved.id, "top", {
    u: moved.top.u,
    v: moved.top.v + 0.001,
  });
  const rows = [
    task("A"),
    task("B", discard(preview, "dismissed")),
    task("C", undo(adopted)),
    task("D", restored),
    task("E", edited),
  ];
  const saved = structuredClone(rows);
  const s = runVotes(rows, "room", "actual");
  assert.equal(s.n, 5);
  assert.equal(s.shown, 4);
  assert.equal(s.accepted, 3);
  assert.deepEqual(s.support, [5, 5, 5, 5]);
  assert.deepEqual(s.votes.variant.support, [5, 5, 5, 5]);
  assert.equal(s.votes.trace.mixed, 1);
  assert.deepEqual(s.votes.activity, {
    unseen: 1,
    notAccepted: 1,
    dismissed: 1,
    undone: 1,
    active: 2,
    redone: 1,
    editedPeople: 1,
    editedPairs: 1,
    insertedPairs: 0,
    removedPairs: 0,
  });
  assert.equal(s.votes.trace.total, 20);
  assert.ok(s.votes.trace.recovered > 0);
  assert.equal(s.before, undefined);
  assert.equal(s.votes.variant.before, undefined);
  assert.deepEqual(rows, saved);
  const match = matchingInputs(compare(rows, "room"), rows);
  const pairs = match.inputs.at(-1)!.ring.pairs;
  const kept = pairs.find((p) => p.id === moved.id)!;
  assert.deepEqual(
    kept,
    edited.ring.pairs.find((p) => p.id === moved.id),
  );
  assert.equal(s.votes.variant.ledger.flatMap((c) => c.sources).filter((p) => !p.m).length, 1);
});

test("AE1 only surviving pair identities are traced, never synthesize a deleted or overwritten turn", () => {
  const preview = suggestion();
  const chosen = accept(preview, preview.previews[0].id, true);
  const p = chosen.ring.pairs.find(assisted)!;
  const i = chosen.ring.pairs.indexOf(p);
  const left = chosen.ring.pairs.at(i - 1)!;
  const removed = deletePair(chosen.ring, p.id);
  const redrawn = insertPair(
    removed,
    edgeRef(removed, left.id)!,
    { u: p.top.u, v: p.top.v },
    { u: p.bottom.u, v: p.bottom.v },
  );
  const newId = redrawn.pairs.find((q) => !removed.pairs.some((z) => z.id === q.id))!.id;
  const other = redrawn.pairs.find((z) => assisted(z))!;
  let final = reposition(
    redrawn,
    other.id,
    "top",
    { u: other.top.u, v: other.top.v + 0.002 },
    true,
  );
  final = reposition(final, other.id, "bottom", { u: other.bottom.u, v: other.bottom.v + 0.001 });
  const rows = [task("A", { ...chosen, ring: final }), task("B"), task("C")];
  const c = compare(rows, "room");
  assert.equal(c.N, 3);
  const reconstructed = matchingInputs(c, rows);
  const activity = runVotes(rows, "room", "actual").votes.activity!;
  assert.equal(activity.insertedPairs, 1);
  assert.equal(activity.removedPairs, 1);
  assert.equal(activity.editedPairs, 1);
  const pairs = reconstructed.inputs[0].ring.pairs;
  assert.deepEqual(
    pairs.map((z) => z.id),
    final.pairs.map((z) => z.id),
  );
  assert.ok(!pairs.some((z) => z.id === p.id));
  for (const id of [newId, other.id])
    assert.deepEqual(
      pairs.find((z) => z.id === id),
      final.pairs.find((z) => z.id === id),
    );
  const v = reassign(c, reconstructed.inputs);
  assert.equal(v.groups.flatMap((g) => g.members).length, 12);
  for (const g of v.groups)
    assert.equal(new Set(g.members.map((m) => m.participantId)).size, g.members.length);
});

test("AE1 matching coordinates change membership only, final locations and one-person votes survive", () => {
  const rows = [0.25, 0.251, 0.313].map((u, i) => row(String(i), [0, u, 0.5, 0.75]));
  const f = compare(rows, "room");
  const inputs = structuredClone(f.inputs);
  inputs[2].ring.pairs[1].top.u = inputs[2].ring.pairs[1].bottom.u = 0.249;
  const v = reassign(f, inputs);
  assert.equal(f.N, v.N);
  assert.equal(
    f.groups.find((g) => g.members.some((m) => m.participantId === "0" && m.index === 1))!.members
      .length,
    2,
  );
  assert.equal(
    v.groups.find((g) => g.members.some((m) => m.participantId === "0" && m.index === 1))!.members
      .length,
    3,
  );
  assert.ok(Math.abs(v.ring!.pairs[1].top.u - 0.251) < 1e-10);
  const links = correspondence(f, v);
  assert.ok(links.changed);
  assert.equal(links.events.find((e) => e.leftCount === 2 && e.rightCount === 3)?.shared, 2);
  const invalid = structuredClone(inputs);
  invalid[2].ring.pairs[1].id = "old";
  assert.throws(() => reassign(f, invalid), /identity/);
});

test("AE1 no traceable, retained tool endpoint means ordinary consensus only", () => {
  const d = suggestion();
  const s = runVotes([task("A"), task("B", discard(d, "dismissed")), task("C")], "room", "actual");
  assert.equal(s.reason, "no-retained");
  assert.equal(s.votes.variant.reason, "no-retained");
  assert.equal(s.votes.fv.changed, false);
  assert.deepEqual(s.methods.M0, s.votes.variant.methods.M0);
  const manual = ["A", "B", "C"].map((p) => row(p));
  assert.throws(() => runVotes(manual, "room", "actual"), /tools/);
});

test("AE3 switch one successful proposal without changing who votes or creating another submission", () => {
  const rows = [0.25, 0.251, 0.313].map((u, i) => row(String(i), [0, u, 0.5, 0.75]));
  const f = structuredClone(rows);
  const p = f[2].selected!.revision.ring.pairs[1];
  p.bottom.u = p.top.u = 0.249;
  p.bottom.source = p.top.source = "assist";
  const original = compare(rows, "room"),
    submitted = compare(f, "room");
  assert.equal(submitted.inputs.length, 3);
  const a = singleSwitches(original, submitted);
  assert.equal(a.trials, 1);
  assert.equal(a.only.changed, 1);
  assert.equal(a.except.changed, 1);
  assert.equal(a.only.count, 0);
  assert.equal(a.only.lost + a.except.lost, 0);
  assert.equal(a.except.disagree, 0);
  assert.equal(a.only.disagree, 1);
  assert.equal(singleSwitches(original, original).trials, 0);
  assert.deepEqual(submitted, compare(f, "room"));
});

test("AE1 a second acceptance traces to the user's intervening complete edit, not the first click", () => {
  const first = suggestion();
  const d = accept(first, first.previews[0].id, true);
  const p = d.ring.pairs.find(assisted)!;
  let ring = reposition(d.ring, p.id, "top", { u: p.top.u, v: p.top.v + 0.001 });
  ring = reposition(ring, p.id, "bottom", { u: p.bottom.u, v: p.bottom.v + 0.003 });
  const fitted = fit(ring, { method: "straighten" });
  assert.ok(fitted.ok);
  const preview = recordPreview(
    { ...d, ring },
    { method: "straighten" },
    fitted,
    ENGINE_VERSION,
    true,
  );
  const next = accept(preview, preview.previews.at(-1)!.id, true);
  assert.ok(assisted(next.ring.pairs.find((q) => q.id === p.id)!));
  const rows = [task("A", next), task("B"), task("C")];
  const provenance = matchingInputs(compare(rows, "room"), rows);
  const used = provenance.inputs[0].ring.pairs.find((q) => q.id === p.id)!;
  const edited = ring.pairs.find((q) => q.id === p.id)!;
  assert.deepEqual(used.top, edited.top);
  assert.deepEqual(used.bottom, edited.bottom);
  assert.notDeepEqual(used.top, first.ring.pairs.find((q) => q.id === p.id)!.top);
});
