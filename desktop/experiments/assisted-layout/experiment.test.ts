import { test } from "node:test";
import assert from "node:assert/strict";
import { row } from "../../tests/rows.ts";
import { reposition } from "../../src/editor/editing.ts";
import { runTeam } from "./experiment.ts";
import { compare } from "../../src/consensus/index.ts";

test("AE1/2 simulated fit keeps the failed and unchanged contributors, preserving actual first versions", () => {
  const rows = ["A", "B", "C", "D"].map((u) => row(u));
  const rev = rows[0].selected!.revision;
  rev.ring = reposition(rev.ring, "p1", "bottom", { u: 0.25, v: 0.753 });
  const child = structuredClone(rows[0].selected!);
  child.revision.parentId = rev.id;
  child.revision.id += "2";
  child.recordId += "2";
  child.revision.outcome = "partial";
  rows[0].receipts.push(child);
  rows[0].selected = child;
  const saved = structuredClone(rows);
  const trial = runTeam(rows, "room", "straighten");
  assert.equal(trial.n, 4);
  assert.equal(trial.applied, 1);
  assert.equal(trial.selectedCount, 4);
  assert.equal(trial.changedGroups, false);
  assert.equal(trial.shown, null);
  assert.equal(trial.accepted, null);
  const real = runTeam(rows, "room", "actual");
  assert.equal(real.shown, 0);
  assert.equal(real.accepted, 0);
  assert.equal(trial.retained, 1);
  assert.equal(trial.calibration!.length, 4);
  assert.equal(trial.calibration![0].record, rows[0].receipts[0].recordId);
  assert.equal(trial.calibration![0].xy.length, 4);
  assert.ok(
    Math.abs(Math.hypot(...trial.calibration![0].xy[1]) - 1 / Math.tan(0.253 * Math.PI)) < 1e-10,
  );
  assert.equal(trial.before!.xy.length, 4);
  assert.equal(runTeam(rows, "room", "actual").calibration, undefined);
  assert.deepEqual(trial.support, [4, 4, 4, 4]);
  assert.deepEqual(trial.direct, [4, 4, 4, 4]);
  assert.equal(trial.reason, "aligned");
  assert.equal(trial.methods.M0.status, "ok");
  assert.equal(trial.methods.M1.status, "aligned");
  assert.equal(trial.members[0].record, rows[0].receipts[0].recordId);
  assert.deepEqual(trial.methods.M0.xy!.length, 4);
  assert.deepEqual(rows, saved);
  assert.equal(runTeam(rows, "room", "actual").reason, "manual");
});

test("AE1/2 no silent assist on an invalid team or a manual record", () => {
  const rows = ["A", "B"].map((p) => row(p));
  const small = runTeam(rows, "room", "straighten");
  assert.equal(small.reason, "participants");
  assert.equal(small.methods.M0.status, "participants");
  rows.push(row("C"));
  const raw = compare(rows, "room");
  const noFit = runTeam(rows, "room", "range");
  assert.equal(noFit.reason, "no-retained");
  assert.equal(noFit.applied, 0);
  assert.equal(noFit.methods.M2.status, "no-retained");
  assert.deepEqual(compare(rows, "room"), raw);
});

test("AE1 imported model, unknown, OOS and mixed rows cannot become simulated hand drawings", () => {
  const rows = ["A", "B", "C"].map((person) => row(person));
  for (const r of rows)
    r.manifest.notice.version = "LOCAL-REPLAY-NO-HUMAN-CONSENT-IMPORT-TIME-ONLY";
  for (const kind of ["semi", "oos", "unknown"]) {
    for (const r of rows) r.receipts[0].revision.program = "历史转换-v2.1-" + kind;
    assert.throws(() => runTeam(rows, "room", "straighten"), /hand-drawn team/);
  }
  rows[0].receipts[0].revision.program = "历史转换-v2.1-manual";
  assert.throws(() => runTeam(rows, "room", "range"), /hand-drawn team/);
  for (const r of rows) r.receipts[0].revision.program = "历史转换-v2.1-manual";
  assert.equal(runTeam(rows, "room", "range").n, 3);
});
