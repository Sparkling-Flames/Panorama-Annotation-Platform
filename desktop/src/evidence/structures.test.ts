import assert from "node:assert/strict";
import test from "node:test";
import { row } from "../../tests/rows.ts";
import { compare, adjust } from "../consensus/index.ts";
import { structures } from "./structures.ts";
import { restorations } from "../consensus/restorations.ts";

test("RV11 仅从明确的相邻实体墙恢复落选角，保留原共识", () => {
  const c = compare([row("A", [0, 0.125, 0.25, 0.5, 0.75]), row("B"), row("C")], "room");
  const [option] = restorations(c);
  assert.equal(option.member.participantId, "A");
  assert.equal(option.ring.pairs.length, 5);
  const ring = c.ring!;
  assert.equal(ring.pairs.length, 4);
  const i = option.after;
  ring.closure = {
    groupId: "D",
    from: ring.pairs[i].id,
    to: ring.pairs[(i + 1) % 4].id,
    evidence: "visible",
  };
  assert.equal(restorations(c).length, 0);
});

test("RV11 同一结构无视起点和方向，拆角、封口和歧义分别处理", () => {
  const c = compare(
    ["A", "B", "C"].map((id) => row(id)),
    "room",
  );
  const [a, b] = c.inputs;
  const pairs = b.ring.pairs;
  pairs.reverse();
  pairs.push(pairs.shift()!);
  assert.equal(structures(c).length, 1);
  b.ring.closure = { from: pairs[0].id, to: pairs[1].id, groupId: "D", evidence: "visible" };
  assert.equal(structures(c).length, 2);
  delete b.ring.closure;
  const split = adjust(c, [{ recordId: a.recordId, pairId: a.ring.pairs[0].id, to: null }]);
  assert.equal(structures(split).length, 2);
  c.groups[0].members[0].ambiguous = true;
  assert.ok(structures(c).some((s) => s.uncertain));
});
