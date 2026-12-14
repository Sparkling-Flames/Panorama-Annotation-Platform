import assert from "node:assert/strict";
import test from "node:test";
import { row } from "../../tests/rows.ts";
import { floorIoU } from "../geometry/floor.ts";
import { assessImage, summarizePeople } from "./report.ts";

test("RV10 凹形底面保留缺口，反向和仅共边不改变交面积", () => {
  const polygon = (...xz: number[][]) => xz.map(([x, z]) => ({ x, z }));
  const l = polygon([0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]);
  const box = polygon([0, 0], [2, 0], [2, 2], [0, 2]);
  assert.equal(floorIoU(l, l.toReversed()), 1);
  assert.ok(Math.abs(floorIoU(box.toReversed(), l)! - 3 / 6) < 1e-10);
  assert.equal(floorIoU(l, polygon([1, 1], [2, 1], [2, 2], [1, 2])), 0);
});

test("RV9/10 两人画出短墙，两人省略。固定首稿后逐人移除重算，未回件、后续修订不投票", () => {
  const rich = [0, 0.125, 0.25, 0.5, 0.75];
  const a = row("A", rich);
  const updated = structuredClone(a.selected!);
  updated.recordId = "child";
  updated.revision.parentId = a.selected!.revision.id;
  updated.revision.id = "revision";
  updated.revision.ring = row("A").selected!.revision.ring;
  a.receipts.push(updated);
  a.selected = updated;
  const list = [
    a,
    row("B", rich),
    row("C"),
    row("D"),
    { ...row("E"), status: "pending" as const, selected: undefined, receipts: [] },
  ];
  const before = structuredClone(list);
  const [g] = assessImage(list);
  assert.deepEqual(g.counts, [
    { corners: 4, people: 2 },
    { corners: 5, people: 2 },
  ]);
  assert.deepEqual(
    [g.assigned, g.returned, g.people.length, g.corners, g.changed],
    [5, 4, 4, 5, 2],
  );
  assert.deepEqual(
    g.people.map((p) => p.peerCorners),
    [4, 4, 5, 5],
  );
  assert.equal(g.people[0].recordId, "r-A-room");
  assert.ok(g.people.every((p) => p.iou! > 0.8 && p.iou! < 1));
  assert.deepEqual(list, before);
  const [three] = assessImage(list.slice(0, 3));
  assert.ok(three.people.every((p) => p.unavailable === "few" && p.iou === undefined));
  const [invalid] = assessImage(["A", "B", "C", "D"].map((p) => row(p, [0, 0.333, 0.666])));
  assert.ok(invalid.people.every((p) => p.unavailable === "no-ring" && p.iou === undefined));
});

test("RV9 同一人跨方式和用途分列，计时异常与无记录不作零，允许工具不等于采用", () => {
  const one = row("A");
  one.selected!.revision.effort.sessions.push({
    activeMs: 24000,
    interrupted: false,
    anomaly: false,
  });
  const two = row("A", undefined, "tools");
  two.task.assist = true;
  two.selected!.revision.blockedFits = 2;
  two.selected!.revision.effort.sessions.push({
    activeMs: 12000,
    interrupted: false,
    anomaly: true,
  });
  const three = row("A", undefined, "trial");
  three.task.purpose = "trial";
  const groups = [one, two, three].flatMap((r) => assessImage([r]));
  assert.equal(groups[1].people[0].blockedFits, 2);
  const people = summarizePeople(groups);
  assert.deepEqual(
    people.map((p) => [p.method, p.purpose, p.timed, p.medianMs, p.shown, p.accepted]),
    [
      ["manual", "formal", 1, 24000, 0, 0],
      ["tools", "formal", 0, undefined, 0, 0],
      ["manual", "trial", 0, undefined, 0, 0],
    ],
  );
});
