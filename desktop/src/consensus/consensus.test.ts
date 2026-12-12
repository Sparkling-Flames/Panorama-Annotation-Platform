import assert from "node:assert/strict";
import test from "node:test";
import { CLOCK, INTERACTION, type Job, type Receipt } from "../contracts.ts";
import { unproject, validateRing } from "../geometry/index.ts";
import type { Pair, Ring } from "../model.ts";
import type { Row } from "../project/rows.ts";
import { adjust, compare, wall, type Comparison } from "./index.ts";
import { teamChanges } from "./selection.ts";

const basic = [0, 0.25, 0.5, 0.75];
function corner(i: number, u: number, top = 0.25, bottom = 0.75): Pair {
  const point = (id: string, v: number) => ({
    id,
    u,
    v,
    original: { u, v },
    source: "click" as const,
  });
  return { id: "p" + i, top: point("t" + i, top), bottom: point("b" + i, bottom) };
}

function row(person: string, us = basic, taskId = "room"): Row {
  const id = person + "-" + taskId;
  const task: Job = {
    id,
    taskId,
    purpose: "formal",
    assist: false,
    target: "room",
    instruction: "",
    media: { id: "image", file: "p.jpg", width: 1024, height: 512, bytes: 256, mime: "image/jpeg" },
  };
  const ring: Ring = { id: "ring", closed: true, pairs: us.map((u, i) => corner(i, u)) };
  const at = "2026-12-12T01:00:00Z";
  const first: Receipt = {
    recordId: "r-" + id,
    receivedAt: at,
    consent: { version: "v1", at },
    revision: {
      assignmentId: id,
      id: "v-" + id,
      parentId: null,
      actual: "specified",
      outcome: "complete",
      createdAt: at,
      note: "",
      program: "1",
      interaction: INTERACTION,
      ring,
      previews: [],
      effort: { rule: CLOCK, sessions: [] },
    },
  };
  return {
    manifest: {
      participantId: person,
      projectId: "project",
      batchId: taskId,
      packageId: "pack-" + id,
      format: "panotask",
      version: 1,
      requires: ["single-room"],
      notice: { version: "v1", text: "test" },
      tasks: [task],
    },
    task,
    receipts: [first],
    selected: first,
    status: "received",
  };
}

function group(c: Comparison, person: string, i: number) {
  return c.groups.find((g) => g.members.some((m) => m.participantId === person && m.index === i))!;
}

test("RV2 freezes first versions, rejects incomplete roots and forks, and keeps two individual replies", () => {
  const a = row("A"),
    b = row("B"),
    partial = row("C"),
    conflict = row("D"),
    other = row("E");
  for (const r of [a, partial]) {
    const child = structuredClone(r.selected!);
    child.recordId += "-child";
    child.revision.parentId = child.revision.id;
    child.revision.id += "-child";
    r.receipts.unshift(child);
    r.selected = child;
  }
  partial.receipts[1].revision.outcome = "partial";
  conflict.status = "conflict";
  other.selected!.revision.actual = "unclear";
  const result = compare([b, a, partial, conflict, other], "room");
  assert.equal(result.N, 2);
  assert.deepEqual(
    result.inputs.map((i) => i.recordId),
    ["r-A-room", "r-B-room"],
  );
  assert.deepEqual(
    result.excluded.map((e) => e.code),
    ["partial", "conflict", "unclear"],
  );
  assert.equal(result.issues[0].code, "participants");
  assert.deepEqual(result.groups, []);
  assert.equal(result.ring, undefined);
  a.receipts[1].revision.ring.pairs[0].top.v = 0.1;
  assert.equal(result.inputs[0].ring.pairs[0].top.v, 0.25);
});

test("RV2 prior issue and late trial receipt stay distinct across conditions, packages and feedback", () => {
  const trial = row("A", basic, "trial"),
    formal = row("A"),
    feedback = row("A", basic, "correction");
  trial.task.purpose = "trial";
  trial.task.assist = true;
  feedback.task.source = {
    assignmentId: formal.task.id,
    revisionId: formal.selected!.revision.id,
    recordId: formal.selected!.recordId,
    ring: formal.selected!.revision.ring,
    feedback: "check",
  };
  const pending: Row = { ...trial, status: "pending", receipts: [], selected: undefined };
  const old = compare([pending, formal, feedback], "room");
  assert.equal(old.N, 0);
  assert.deepEqual(old.excluded.map((x) => x.code).sort(), ["feedback", "purpose", "unknown"]);
  const updated = compare([trial, formal, feedback], "room");
  assert.deepEqual(updated.excluded.map((x) => x.code).sort(), ["feedback", "purpose", "repeat"]);
  assert.throws(() => compare([trial, formal], "room", { exposure: "repeat" }));
  const secondary = compare([trial, formal], "room", { exposure: "repeat", reason: "test" });
  assert.deepEqual(secondary.inputs[0].priorAssignmentIds, [trial.task.id]);
  assert.equal(secondary.inputs[0].exposure, "repeat");
  assert.equal(
    old.excluded.some((x) => x.code === "unknown"),
    true,
  );
});

test("RV2 optional assistance is filtered by first-version display and acceptance, including undo", () => {
  const team = ["A", "B", "C"].map((p) => row(p));
  for (const r of team) r.task.assist = true;
  for (const r of team.slice(1)) {
    const { ring, previews } = r.selected!.revision;
    previews.push({
      id: "a",
      input: ring,
      output: ring,
      options: {},
      sequence: 1,
      angle: 0,
      engine: "manhattan-1",
      actions: r === team[1] ? ["shown", "dismissed"] : ["shown", "accepted", "undone"],
    });
  }
  const manual = row("D", basic, "manual");
  const shown = compare([...team, manual], "room", { assist: "shown" });
  assert.deepEqual(
    shown.inputs.map((i) => i.participantId),
    ["B", "C"],
  );
  assert.equal(shown.excluded.find((x) => x.participantId === "D")?.code, "condition");
  assert.deepEqual(
    compare(team, "room", { assist: "accepted" }).inputs.map((i) => i.participantId),
    ["C"],
  );
  assert.deepEqual(
    compare(team, "room", { assist: "unseen" }).inputs.map((i) => i.participantId),
    ["A"],
  );
  assert.throws(() => compare(team, "room", { assist: "unsupported" as "all" }));
});

test("RV2 pending, disabled, incompatible and unsuitable records are not votes, including after a target decision", () => {
  const pending = row("A"),
    disabled = row("B"),
    stale = row("C"),
    unsuitable = row("D");
  pending.status = "pending";
  pending.receipts = [];
  pending.selected = undefined;
  disabled.status = "disabled";
  stale.selected!.revision.interaction = "old";
  unsuitable.selected!.revision.actual = "unsuitable";
  const c = compare([pending, disabled, stale, unsuitable], "room", {
    targets: { [unsuitable.selected!.recordId]: "room" },
  });
  assert.equal(c.N, 0);
  assert.deepEqual(
    c.excluded.map((e) => e.code),
    ["pending", "disabled", "version", "unsuitable"],
  );
});

test("RV2 prior draft or feedback even without a final distinguishes repeat from unknown", () => {
  const prior = ["A", "B", "C"].map((p): Row => ({
    ...row(p, basic, "previous"),
    status: "reported",
    selected: undefined,
    receipts: [],
  }));
  prior[0].reported = "draft";
  prior[1].feedbackOpenedAt = "2026-12-12T03:00:00Z";
  prior[2].reported = "skipped";
  const c = compare([...prior, row("A"), row("B"), row("C")], "room");
  assert.deepEqual(
    c.excluded.filter((e) => e.taskId === "room").map((e) => e.code),
    ["repeat", "repeat", "unknown"],
  );
  const team = [...prior, row("A"), row("B"), row("C")];
  const unknown = compare(team, "room", { exposure: "unknown", reason: "check prior reports" });
  prior[2].reported = "draft";
  const delta = teamChanges(unknown, team);
  assert.equal(delta.currentN, 0);
  assert.equal(delta.newRecords, 0);
  assert.deepEqual(delta.people, ["C"]);
});

test("RV3 reversed, rotated and unequal rings keep first-submission midpoints across the seam", () => {
  const a = row("A", [0.99, 0.25, 0.5, 0.75]);
  const b = row("B", [0.5, 0.4, 0.25, 0.01, 0.75, 0.65]);
  const c = row("C");
  c.selected!.revision.ring.pairs[0].top = { ...corner(0, 0.98, 0.23).top, source: "manual" };
  c.selected!.revision.ring.pairs[0].bottom = corner(0, 0.02, 0.25, 0.77).bottom;
  const result = compare([c, b, a], "room");
  assert.deepEqual(result, compare([b, a, c], "room"));
  assert.equal(result.ring?.pairs.length, 4);
  assert.deepEqual(
    result.groups.filter((g) => !g.selected).map((g) => g.members.length),
    [1, 1],
  );
  const g = group(result, "A", 0);
  assert.deepEqual(
    g.members.map((m) => m.index),
    [0, 3, 0],
  );
  assert.ok(Math.abs(g.pair!.top.u) < 1e-9);
  assert.equal(g.pair!.top.v, 0.25);
  assert.equal(g.pair!.bottom.v, 0.75);
  assert.equal(g.members[2].pair.top.u, 0.98);
  assert.equal(g.pair!.top.source, "consensus");
});

test("RV3 skip costs apply per observation, complete linkage cannot chain A-B-C and ties are stable", () => {
  // At latitude +/-45 degrees the first two distances exceed 7.5 degrees,
  // but each is cheaper than skipping two points. A-C costs more than both skips.
  const triplet = (us: number[]) => us.map((u, i) => row("ABC"[i], [u, ...basic.slice(1)]));
  const c = compare(triplet([0, 0.05, 0.085]), "room");
  assert.deepEqual(
    group(c, "C", 0).members.map((m) => m.participantId),
    ["B", "C"],
  );
  assert.equal(group(c, "A", 0).selected, false);
  const team = triplet([0.96, 0, 0.04]);
  const tied = compare(team, "room");
  assert.deepEqual(
    group(tied, "A", 0).members.map((m) => m.participantId),
    ["A", "B"],
  );
  assert.ok(group(tied, "C", 0).ambiguous);
  assert.deepEqual(tied, compare(team.reverse(), "room"));
  const split = compare([row("A"), row("B", [0.99, 0.01, ...basic.slice(1)]), row("C")], "room");
  assert.ok(group(split, "A", 0).members[0].ties.includes("alignment"));
  assert.equal(group(split, "B", 0), group(split, "A", 0));
});

test("RV3/RV5 three selected corners or self-intersecting medians never publish a collective ring", () => {
  const tri = compare(
    ["A", "B", "C"].map((p) => row(p, [0, 0.3, 0.6])),
    "room",
  );
  assert.equal(tri.issues[0].code, "corners");
  assert.equal(tri.ring, undefined);
  // Projective transformation of (x,y) = ([0,2,1,3], y) keeps incidence.
  // Each input is simple. At the median [0,2,2,1] the first and third edges cross.
  const team = [
    [0, 1, 2, 1],
    [0, 2, 3, 2],
    [0, 3, 1, 0],
  ].map((ys, i) => {
    const r = row("ABC"[i]);
    const ring = r.selected!.revision.ring;
    ring.pairs = ys.map((y, j) => {
      const scale = 1 + y / 100;
      const p = unproject([0, 2, 1, 3][j] / scale, -20 / scale, 2);
      return corner(j, p.top.u, p.top.v, p.bottom.v);
    });
    assert.deepEqual(validateRing(ring), []);
    return r;
  });
  const invalid = compare(team, "room");
  assert.ok(invalid.issues.some((i) => i.code === "intersection"));
  assert.equal(invalid.ring, undefined);
  assert.equal(invalid.groups.length, 4);
});

test("RV4 two disjoint halves vote in both ends without any joint coverage", () => {
  const team = Array.from({ length: 10 }, (_, i) =>
    row("W" + i, i < 5 ? [0, 0.125, 0.25, 0.5, 0.75] : [0, 0.25, 0.375, 0.5, 0.75]),
  );
  for (const r of team.slice(0, 4)) r.selected!.revision.ring.pairs.splice(4, 0, corner(5, 0.625));
  const c = compare(team, "room");
  const a = group(c, "W0", 1),
    b = group(c, "W9", 2);
  assert.ok(a.selected && b.selected);
  assert.equal(group(c, "W0", 4).members.length, 4);
  assert.equal(group(c, "W0", 4).selected, false);
  assert.equal(c.issues[0].code, "coverage");
  assert.equal(c.ring, undefined);
  const edge = wall(c, a.id, b.id);
  assert.equal(edge.aSupport.length, 5);
  assert.equal(edge.bSupport.length, 5);
  assert.deepEqual(edge.both, []);
  assert.deepEqual(edge.direct, []);
  assert.deepEqual(
    edge.people.map((p) => p.kind),
    [...Array(5).fill("only-a"), ...Array(5).fill("only-b")],
  );
});

test("RV4 even adjacent collective corners can have no direct segment in any reply", () => {
  const team = [0.075, 0.125, 0.175].map((u, i) => row("ABC"[i], [0, u, 0.25, 0.5, 0.75]));
  // Far enough apart in latitude that the extra observations cannot match.
  team[0].selected!.revision.ring.pairs[1] = corner(1, 0.075, 0.12, 0.88);
  team[2].selected!.revision.ring.pairs[1] = corner(1, 0.175, 0.38, 0.62);
  const c = compare(team, "room");
  assert.equal(c.ring?.pairs.length, 4);
  const edge = wall(c, group(c, "A", 0).id, group(c, "A", 2).id);
  assert.deepEqual(edge.both, ["A", "B", "C"]);
  assert.deepEqual(edge.direct, []);
  assert.ok(edge.people.every((p) => p.kind === "intervening"));
  assert.ok(c.walls.some((w) => !w.direct.length && w.both.length === 3));
});

test("RV5 an independent edit splits and restores a group and cannot double-vote", () => {
  const original = compare(
    ["A", "B", "C"].map((p) => row(p)),
    "room",
  );
  const member = group(original, "A", 0).members[0];
  const edit = { recordId: member.recordId, pairId: member.pair.id, to: null };
  const split = adjust(original, [edit]);
  assert.equal(split.source, "adjusted");
  assert.equal(group(split, "A", 0).members.length, 1);
  assert.equal(group(original, "A", 0).members.length, 3);
  const merged = adjust(split, [{ ...edit, to: group(split, "B", 0).id }]);
  assert.equal(group(merged, "A", 0).members.length, 3);
  assert.deepEqual(adjust(original, merged.adjustments!), merged);
  assert.throws(() => adjust(split, [{ ...edit, to: group(split, "A", 1).id }]));
  const swap = adjust(original, [
    { ...edit, to: group(original, "B", 1).id },
    { ...edit, pairId: "p1", to: group(original, "B", 0).id },
  ]);
  assert.equal(swap.ring, undefined);
  assert.equal(swap.issues[0].code, "order");
});

function spaceRows(person: string, kind: "doorway" | "candidate", us: number[], from?: number) {
  const a = row(person, [0.51, 0.64, 0.75, 0.89], "left"),
    b = row(person, us, "right");
  a.task.space = { kind, groupId: "s", label: "left", key: "A", anchor: { u: 0.6, v: 0.5 } };
  b.task.space = { kind, groupId: "s", label: "right", key: "B", anchor: { u: 0.2, v: 0.5 } };
  a.manifest.tasks.push(b.task);
  a.manifest.requires = ["spaces-1"];
  b.manifest = a.manifest;
  a.selected!.revision.outcome = "partial";
  if (from !== undefined)
    b.selected!.revision.ring.closure = {
      groupId: "s",
      from: "p" + from,
      to: "p" + ((from + 1) % us.length),
      evidence: "visible",
    };
  return [a, b];
}

test("DR4 expert reassignment within a package never grants a person two votes for one target", () => {
  const [a, b] = spaceRows("A", "candidate", basic);
  a.selected!.revision.outcome = "complete";
  a.selected!.revision.actual = "unclear";
  const targets = { [a.selected!.recordId]: "right" };
  const unresolved = compare([a, b], "right", { targets });
  assert.equal(unresolved.N, 0);
  assert.deepEqual(
    unresolved.excluded.map((e) => e.code),
    ["duplicate", "duplicate"],
  );
  const selected = compare([a, b], "right", { targets, assignmentIds: [a.task.id] });
  assert.equal(selected.N, 1);
  assert.equal(selected.inputs[0].taskId, "left");
  assert.equal(selected.inputs[0].expertTarget, "right");

  // The same doorway footprint is one answer for B, never a pair of distinct rooms.
  const [left, right] = spaceRows("B", "doorway", [0, 0.1, 0.4, 0.5], 3);
  Object.assign(left.selected!.revision, {
    outcome: "complete",
    actual: "other",
    actualSpaceKey: "B",
    ring: structuredClone(right.selected!.revision.ring),
  });
  const bothRight = { targets: { [left.selected!.recordId]: "right" } };
  assert.equal(compare([left, right], "right").N, 1);
  assert.deepEqual(
    compare([left, right], "right", bothRight).excluded.map((x) => x.code),
    ["duplicate", "duplicate"],
  );
  const chosen = compare([left, right], "right", { ...bothRight, assignmentIds: [right.task.id] });
  assert.deepEqual(
    chosen.inputs.map((x) => x.assignmentId),
    [right.task.id],
  );
});

test("DR1/4 an explicit different self-report remains unclassified until an expert resolves it", () => {
  const [a, b] = spaceRows("A", "candidate", basic);
  Object.assign(a.selected!.revision, {
    outcome: "complete",
    actual: "other",
    actualSpaceKey: "B",
    note: "画的是右侧",
  });
  b.selected!.revision.outcome = "partial";
  for (const task of ["left", "right"]) {
    const c = compare([a, b], task);
    assert.equal(c.N, 0);
    const conflict = c.excluded.find((e) => e.taskId === "left")!;
    assert.equal(conflict.code, "other");
    assert.equal(conflict.actualSpaceKey, "B");
  }
  const c = compare([a, b], "right", { targets: { [a.selected!.recordId]: "right" } });
  assert.equal(c.N, 1);
  assert.equal(c.inputs[0].taskId, "left");
  assert.equal(c.inputs[0].actualSpaceKey, "B");
  assert.equal(c.inputs[0].expertTarget, "right");
});

test("DR3/4 same-package rooms share one exposure and a consistent physical opening survives reversal", () => {
  const us = [0, 0.1, 0.4, 0.5];
  const team = ["A", "B", "C"].flatMap((p) =>
    spaceRows(p, "doorway", p === "B" ? [...us].reverse() : us, 3),
  );
  team[1].selected!.revision.ring.closure!.evidence = "inferred";
  team[3].selected!.revision.actual = "unclear";
  const classified = { targets: { [team[3].selected!.recordId]: "right" } };
  assert.equal(compare(team, "left", classified).N, 0);
  assert.equal(compare(team, "right").N, 2);
  const c = compare(team, "right", classified);
  assert.equal(c.N, 3);
  assert.equal(c.inputs[1].actual, "unclear");
  assert.equal(c.inputs[1].expertTarget, "right");
  assert.equal(c.ring?.closure?.groupId, "s");
  assert.equal(c.ring?.closure?.evidence, "inferred");
  const opening = c.walls.find((w) => w.virtual.length)!;
  assert.deepEqual(opening.virtual, ["A", "B", "C"]);
  assert.deepEqual(opening.direct, []);
  assert.equal(validateRing(c.ring!).length, 0);
});

test("DR3/RV4 opposite orientation and wrap adjacency count direct, virtual and intervening separately", () => {
  const c = compare(
    [
      ...spaceRows("A", "candidate", [0, 0.125, 0.25, 0.5, 0.75]),
      ...spaceRows("B", "candidate", [0, 0.75, 0.5, 0.25]),
      ...spaceRows("C", "candidate", basic, 0),
    ],
    "right",
  );
  const e = wall(c, group(c, "A", 0).id, group(c, "A", 2).id);
  assert.deepEqual(e.both, ["A", "B", "C"]);
  assert.deepEqual(e.direct, ["B"]);
  assert.deepEqual(e.virtual, ["C"]);
  assert.deepEqual(
    e.people.map((p) => p.kind),
    ["intervening", "direct", "virtual"],
  );
  assert.equal(c.ring, undefined);
  assert.ok(c.issues.some((i) => i.code === "closure-conflict"));
});

test("DR3 dropped virtual endpoint cannot silently become a physical collective wall", () => {
  const c = compare(
    [
      ...spaceRows("A", "doorway", basic, 0),
      ...spaceRows("B", "doorway", basic, 0),
      ...spaceRows("C", "doorway", [0, 0.125, 0.25, 0.5, 0.75], 0),
    ],
    "right",
  );
  assert.equal(c.N, 3);
  assert.equal(c.ring, undefined);
  const dropped = group(c, "C", 1);
  assert.equal(dropped.selected, false);
  assert.deepEqual(wall(c, group(c, "C", 0).id, dropped.id).virtual, ["C"]);
  assert.ok(c.issues.some((i) => i.code === "closure-endpoint" && i.ids.includes(dropped.id)));
});

test("DR2/4 later revisions cannot conceal identical first room footprints", () => {
  const [a, b] = spaceRows("A", "doorway", [0, 0.1, 0.4, 0.5], 3);
  const original = a.receipts[0].revision;
  original.outcome = "complete";
  const changed = structuredClone(a.receipts[0]);
  changed.recordId = "changed";
  changed.revision.id = "v2";
  changed.revision.parentId = original.id;
  a.receipts.push(changed);
  a.selected = changed;
  changed.revision.ring.closure = { groupId: "s", from: "p3", to: "p0", evidence: "visible" };
  original.ring = structuredClone(b.selected!.revision.ring);
  for (const { top, bottom } of original.ring.pairs) {
    top.u = top.original.u = (top.u + 0.01) % 1;
    bottom.u = bottom.original.u = (bottom.u + 0.99) % 1;
  }
  for (const target of ["left", "right"]) {
    const c = compare([a, b], target);
    assert.equal(c.N, 0);
    assert.ok(c.excluded.some((x) => x.code === "identical"));
  }
});

test("DR3 equal merge distances inside a fully matched group do not invalidate a doorway", () => {
  const team = [1023 / 1024, 0, 1 / 1024].flatMap((u, i) =>
    spaceRows("W" + i, "doorway", [u, 0.1, 0.4, 0.5], 3),
  );
  const c = compare(team, "right");
  assert.equal(c.N, 3);
  assert.ok(c.ring?.closure);
  assert.ok(c.groups.every((g) => g.members.length === 3 && !g.ambiguous));
});
