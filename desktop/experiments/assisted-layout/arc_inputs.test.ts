import { test } from "node:test";
import assert from "node:assert/strict";
import { row, corner } from "../../tests/rows.ts";
import { fit, ENGINE_VERSION } from "../../src/geometry/index.ts";
import { accept, recordPreview, undo } from "../../src/core/history.ts";
import { reposition } from "../../src/editor/editing.ts";
import { arcTeam, realWall, cohortsFor, buildingSplit } from "./arc_inputs.ts";

function sample(person: string) {
  const r = row(person);
  const v = r.selected!.revision;
  v.ring = reposition(v.ring, "p1", "bottom", { u: 0.25, v: 0.754 });
  return r;
}
function accepted() {
  const r = sample("A");
  r.task.assist = true;
  const v = r.selected!.revision;
  const g = fit(v.ring, { method: "straighten" });
  assert.ok(g.ok);
  const preview = recordPreview(
    { ring: v.ring, sequence: 0, past: [], future: [], previews: [] },
    { method: "straighten" },
    g,
    ENGINE_VERSION,
    true,
  );
  return accept(preview, preview.previews[0].id, true);
}
test("AE1 X-linked edits cannot certify inherited heights or combine snapshots", () => {
  const d = accepted();
  const rows = ["A", "B", "C"].map(sample);
  rows.forEach((r) => (r.task.assist = true));
  const rev = rows[0].selected!.revision;
  rev.previews = d.previews;
  rev.ring = d.ring;
  const audit = () => arcTeam(rows, "room", "actual");
  const p = d.ring.pairs.find((q, i) => q.bottom.v !== d.previews[0].input.pairs[i].bottom.v)!;
  const x = (p.top.u + 1 / 1024) % 1;
  rev.ring = reposition(d.ring, p.id, "top", { u: x, v: p.top.v }, true);
  const mixed = audit();
  assert.equal(mixed.trace.mixed, 1);
  assert.equal(mixed.n, 3);
  assert.ok(mixed.ledger.some((g) => g.sources.some((s) => s.person === "A" && !s.m)));
  assert.deepEqual(mixed.sources[0].unresolved, [d.ring.pairs.indexOf(p) + 1]);
  assert.equal(mixed.sources[0].snapshot, null);
  rev.ring = reposition(rev.ring, p.id, "top", { u: x, v: p.top.v + 0.001 });
  rev.ring = reposition(rev.ring, p.id, "bottom", { u: x, v: p.bottom.v + 0.001 });
  assert.equal(audit().trace.mixed, 0);
  assert.equal(audit().sources[0].snapshot, null);
  rev.ring = d.ring;
  assert.equal(audit().sources[0].snapshot, "input");
  const undone = undo(d);
  rev.previews = undone.previews;
  rev.ring = undone.ring;
  assert.equal(audit().sources[0].snapshot, "final");
});

test("A wall needs two persistent manual pairs adjacent in the same physical snapshot", () => {
  const ring = sample("r").selected!.revision.ring;
  const [a, b, , d] = ring.pairs;
  assert.ok(realWall(ring, a, b));
  assert.ok(realWall(ring, b, a));
  assert.ok(realWall(ring, d, a));
  assert.equal(
    realWall({ ...ring, pairs: [a, corner(7, 0.1), ...ring.pairs.slice(1)] }, a, b),
    false,
  );
  assert.equal(
    realWall({ ...ring, pairs: [{ ...a, gapAfter: true }, ...ring.pairs.slice(1)] }, a, b),
    false,
  );
  assert.equal(
    realWall(
      { ...ring, closure: { from: d.id, to: a.id, groupId: "x", evidence: "visible" } },
      d,
      a,
    ),
    false,
  );
  assert.equal(realWall(ring, a, { ...b, top: { ...b.top, id: "stale" } }), false);
  assert.equal(realWall(ring, a, { ...b, top: { ...b.top, source: "assist" } }), false);
});

test("Editing an entire corner after acceptance cannot fabricate walls from different snapshots", () => {
  const d = accepted();
  const rows = ["A", "B", "C"].map(sample);
  rows.forEach((r) => (r.task.assist = true));
  const v = rows[0].selected!.revision;
  v.previews = d.previews;
  v.ring = d.ring;
  const clean = arcTeam(rows, "room", "actual");
  assert.deepEqual(
    clean.ledger.map((c) => c.manualDirect.length),
    [3, 3, 3, 3],
  );
  assert.deepEqual(
    clean.turns.map((t) => t.length),
    [3, 3, 3, 3],
  );
  assert.ok(clean.ledger.every((c) => c.manualTurn.includes("A")));
  const i = d.ring.pairs.findIndex(
    (p, i) => p.bottom.source === "assist" && d.ring.pairs[(i + 1) % 4].bottom.source === "assist",
  );
  assert.ok(i >= 0);
  const p = d.ring.pairs[i];
  v.ring = reposition(d.ring, p.id, "top", { u: p.top.u, v: p.top.v + 0.001 });
  v.ring = reposition(v.ring, p.id, "bottom", { u: p.bottom.u, v: p.bottom.v + 0.002 });
  const revised = arcTeam(rows, "room", "actual");
  assert.deepEqual(
    revised.ledger.map((c) => c.direct.length),
    [3, 3, 3, 3],
  );
  assert.equal(revised.ledger[i].manualDirect.includes("A"), false);
  assert.equal(revised.turns[i].length, 2);
  assert.equal(revised.turns[(i + 1) % 4].length, 2);
  assert.equal(revised.ledger[i].manualTurn.includes("A"), false);
  assert.equal(revised.ledger[(i + 1) % 4].manualTurn.includes("A"), false);
  assert.equal(revised.ledger[i].sources.find((a) => a.person === "A")!.m![2], p.bottom.v + 0.002);
  const prev = undo(d);
  v.previews = prev.previews;
  v.ring = prev.ring;
  const undone = arcTeam(rows, "room", "actual");
  assert.equal(undone.reason, "no-retained");
  assert.deepEqual(
    undone.ledger.map((c) => c.manualDirect.length),
    [3, 3, 3, 3],
  );
});

test("Complementary optional-use panels preserve every voter, keep assignment fixed across images", () => {
  const people = Array.from("ABCDE");
  const rows = people.map(sample);
  const save = structuredClone(rows);
  const [a, b] = cohortsFor(people);
  const [x, y] = cohortsFor([...people].reverse());
  assert.deepEqual(a, x);
  assert.deepEqual(b, y);
  assert.equal(a.size + b.size, 5);
  for (const id of people) assert.notEqual(a.has(id), b.has(id));
  const one = arcTeam(rows, "room", "straighten", a);
  const two = arcTeam(rows, "room", "straighten", b);
  assert.deepEqual(
    one.members.map((p) => p.record),
    two.members.map((p) => p.record),
  );
  assert.equal(one.applied! + two.applied!, 5);
  assert.deepEqual(one.support, [5, 5, 5, 5]);
  assert.deepEqual(rows, save);
  assert.throws(() => arcTeam(rows, "room", "actual"), /tools/);
});
test("Development and reserved buildings are an exact partition, unknown formats fail closed", () => {
  const ids = ["a", "b", "c"];
  const p = buildingSplit(ids, ["a", "c"]);
  assert.deepEqual(p.development, ["a", "c"]);
  assert.deepEqual(p.reserved, ["b"]);
  assert.throws(() => buildingSplit(["a", "b"], ["a", "c"]), /building/i);
  assert.throws(() => buildingSplit(["a", "b"], ["a", "a"]), /building/i);
});
