import assert from "node:assert/strict";
import test from "node:test";
import { basic, corner, row, spaceRows } from "../../tests/rows.ts";
import { compare } from "../consensus/index.ts";
import { unproject } from "../geometry/index.ts";
import { expertGaps, inspectGeometry } from "./geometry.ts";

test("RV12 斜封口不影响实体墙偏角，层高按各角墙脚反算", () => {
  const team = ["A", "B", "C"].flatMap((id) => {
    const [left, right] = spaceRows(id, "doorway", basic, 3);
    const ring = right.selected!.revision.ring;
    ring.pairs = [
      [-2, -2],
      [2, -2],
      [2, 2],
      [-1, 2],
    ].map(([x, z], i) => {
      const { top, bottom } = unproject(x, z, 1.8 + i / 10);
      return corner(i, top.u, top.v, bottom.v);
    });
    return [left, right];
  });
  const c = compare(team, "right");
  const check = inspectGeometry(c, 1024)!;
  assert.ok(check.worst!.degrees! < 1e-8);
  assert.equal(check.corners.find((p) => p.virtual)?.id, c.ring!.closure!.from);
  assert.ok(Math.abs(check.high.height - check.low.height - 0.3) < 1e-8);
});

test("RV12 按提交点跨缝取短距，无候选或主轴并列时不报告虚假的零偏角", () => {
  const us = Array.from({ length: 8 }, (_, i) => i / 8);
  const team = ["A", "B", "C"].map((id) => row(id, us));
  const first = team[0].selected!.revision.ring.pairs[0];
  first.top = { ...first.top, u: 0.995, source: "manual", original: { u: 0.97, v: 0.25 } };
  assert.equal(inspectGeometry(compare(team.slice(1), "room"), 2000), undefined);
  const c = compare(team, "room");
  const snapshot = structuredClone(c);
  const check = inspectGeometry(c, 2000)!;
  assert.equal(check.worst, undefined);
  assert.equal(check.farthest.offset.part, "top");
  assert.equal(check.farthest.offset.participantId, "A");
  const copy = structuredClone(c.ring!);
  copy.pairs.reverse();
  copy.pairs.find((p) => p.id === check.farthest.id)!.top.u = 0.002;
  const gap = expertGaps(c, c, copy, 2000);
  assert.ok(Math.abs(gap.consensus!.px - 4) < 1e-8);
  assert.ok(Math.abs(gap.submitted!.px - 14) < 1e-8);
  assert.ok(Math.abs(check.farthest.offset.px - 10) < 1e-8);
  assert.deepEqual(c, snapshot);
});
