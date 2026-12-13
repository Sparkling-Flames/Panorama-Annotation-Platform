import { test } from "node:test";
import assert from "node:assert/strict";
import { row } from "../../tests/rows.ts";
import { reposition } from "../../src/editor/editing.ts";
import { withheld } from "./withheld.ts";

test("The withheld drawing is absent from voting, manual anchors, use flags and all initializers", () => {
  const rows = [..."ABCDEF"].map((c, i) => {
    const r = row(c),
      v = r.selected!.revision;
    v.ring = reposition(v.ring, "p1", "bottom", { u: 0.25, v: 0.751 + 0.001 * i });
    return r;
  });
  rows[5].status = "pending";
  const folds = withheld(rows, "room");
  assert.equal(folds.length, 5);
  assert.ok(folds.every((x) => x.train.n === 4));
  const omit = folds.find((f) => !f.train.members.some((m) => m.person === "A"))!;
  assert.deepEqual(omit.train.members.map((p) => p.person).sort(), ["B", "C", "D", "E"]);
  assert.ok(omit.train.ledger.every((g) => g.sources.every((t) => t.person !== "A")));
  const v = rows[0].selected!.revision;
  v.ring = reposition(v.ring, "p1", "bottom", { u: 0.25, v: 0.78 });
  const altered = withheld(rows, "room").find(
    (f) => !f.train.members.some((m) => m.person === "A"),
  )!;
  assert.notDeepEqual(altered.test, omit.test);
  assert.deepEqual(altered.train, omit.train);
  assert.deepEqual(withheld(rows.slice(0, 3), "room"), []);
});

test("Model or tool tasks are not an eligible source for a historical leave-one-out study", () => {
  const rows = [..."ABCD"].map((c) => row(c));
  rows.forEach((r) => (r.task.assist = true));
  assert.throws(() => withheld(rows, "room"), /manual/);
});

test("Leaving one person out before the tool keeps a complete trace for every remaining seat", () => {
  const rows = [..."ABCDE"].map((c) => row(c));
  const folds = withheld(rows, "room", true);
  assert.equal(folds.length, 5);
  for (const [i, { train }] of folds.entries()) {
    const omitted = rows[i].manifest.participantId;
    assert.ok(train.ballot);
    assert.equal(train.ballot.seats.length, 4);
    assert.ok(train.ballot.seats.every((p) => p.person !== omitted && p.marks.length === 4));
    assert.equal(train.calibration, undefined);
  }
});
