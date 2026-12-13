import { test } from "node:test";
import assert from "node:assert/strict";
import { row, corner } from "../../tests/rows.ts";
import { prepareTeam } from "./experiment.ts";
import { ballotTrace } from "./ballot_trace.ts";

test("Trace enumerates every eligible input and minority group, including an intervening point", () => {
  const people = ["A", "B", "C", "D", "E"].map((p) => row(p));
  const ring = people[0].selected!.revision.ring;
  ring.pairs.splice(1, 0, corner(8, 0.125));
  const state = prepareTeam(people, "room", "straighten");
  const t = ballotTrace(state);
  assert.equal(state.c.N, 5);
  assert.equal(t.seats.length, 5);
  assert.equal(t.groups.length, 5);
  assert.equal(t.seats[0].marks.length, 5);
  assert.equal(t.seats[0].marks.filter((x) => x.selected).length, 4);
  assert.equal(t.seats[0].marks[1].index, 2);
  assert.equal(t.groups.find((x) => !x.selected)!.support, 1);
  assert.equal(t.seats[0].walls.filter((x) => x === "intervening").length, 1);
  assert.equal(t.seats[1].walls.filter((x) => x === "direct").length, 4);
  assert.equal(t.seats[0].marks[1].manual!.top.id, ring.pairs[1].top.id);
  const that = state.c.groups.find((g) => !g.selected)!;
  that.members.push(that.members[0]);
  assert.throws(() => ballotTrace(state), /vote|identity|source|coverage/i);
});
test("A missing ring never loses the attempted group or gains invented adjacency", () => {
  const state = prepareTeam(
    ["A", "B"].map((p) => row(p)),
    "room",
    "straighten",
  );
  const t = ballotTrace(state);
  assert.equal(state.c.ring, undefined);
  assert.deepEqual(
    t.seats.map((x) => x.walls),
    [[], []],
  );
  assert.deepEqual(
    t.seats.map((x) => x.marks.length),
    [4, 4],
  );
  assert.ok(t.groups.every((g) => g.order === null));
  assert.equal(t.groups.length, 0);
  assert.ok(t.seats.every((x) => x.marks.every((p) => p.group === null && p.selected === null)));
  const submitted = prepareTeam(
    ["A", "B", "C"].map((p) => row(p)),
    "room",
    "straighten",
  );
  submitted.c.groups[0].members[0].index = 99;
  assert.throws(() => ballotTrace(submitted), /identity|source/i);
});
