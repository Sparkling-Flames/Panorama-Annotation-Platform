import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkDecisions } from "./decisions.ts";
import type { Project } from "./model.ts";

// Frozen once with 1.6.1 decide() and three synthetic replies. Do not regenerate on replay.
test("RV5 corner-1 回放保留人数不足、成环与人工拆角时的墙段证据", () => {
  const file = new URL("../../tests/fixtures/corner-1.json", import.meta.url);
  const project: Project = JSON.parse(readFileSync(file, "utf8"));
  const [early, saved] = project.reviews!;
  assert.equal(early.algorithm.issues[0].code, "participants");
  assert.equal(early.algorithm.ring, undefined);
  assert.equal(saved.algorithm.algorithm.version, "corner-1");
  assert.equal(saved.algorithm.ring?.pairs.length, 4);
  assert.deepEqual(saved.algorithm.walls[0].direct, ["A", "B", "C"]);
  assert.equal(saved.expert.basis, "adjusted");
  assert.deepEqual(saved.inspected[0].direct, ["B", "C"]);
  checkDecisions(project);

  saved.adjusted!.groups[0].selected = false;
  assert.throws(() => checkDecisions(project), /review.adjusted/);
});
