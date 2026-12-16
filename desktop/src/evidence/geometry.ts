import type { Comparison } from "../consensus/types.ts";
import type { Ring } from "../model.ts";

// An expert may reorder, restore or insert corners. Only group IDs carry correspondence.
export function expertGaps(original: Comparison, basis: Comparison, ring: Ring, width: number) {
  const consensus = new Map(original.ring?.pairs.map((p) => [p.id, p]));
  const groups = new Map(basis.groups.map((g) => [g.id, g]));
  type Gap = ReturnType<typeof largestShift> & { corner: number; person?: string };
  let prior: Gap | undefined, submitted: Gap | undefined;
  let matched = 0;
  for (const [i, pair] of ring.pairs.entries()) {
    const corner = i + 1;
    const before = consensus.get(pair.id);
    if (before) {
      const shift = largestShift(before, pair, width);
      if (!prior || prior.px < shift.px) prior = { corner, ...shift };
    }
    const group = groups.get(pair.id);
    if (!group || group.ambiguous) continue;
    matched++;
    for (const m of group.members) {
      const shift = largestShift(m.pair, pair, width);
      if (!submitted || submitted.px < shift.px)
        submitted = { corner, person: m.participantId, ...shift };
    }
  }
  return { consensus: prior, submitted, matched };
}
import { degrees, estimateAxis, wallDeviation } from "../geometry/axes.ts";
import { isVirtual, largestShift, project } from "../geometry/index.ts";

// A comparison only exposes a ring after validating its geometry and cyclic order.
export function inspectGeometry(c: Comparison, width: number) {
  const { ring } = c;
  if (!ring) return;
  const groups = new Map(c.groups.map((g, i) => [g.id, { group: g, label: "C" + (i + 1) }]));
  const points = ring.pairs.map((p) => project(p)!);
  const physical = ring.pairs.map((_, i) => !isVirtual(ring, i));
  const axis = estimateAxis(points, physical);
  const corners = ring.pairs.map((pair, i) => {
    const { group, label } = groups.get(pair.id)!;
    const j = (i + 1) % points.length;
    const offset = group.members
      .map((m) => ({ participantId: m.participantId, ...largestShift(m.pair, pair, width) }))
      .reduce((a, b) => (a.px >= b.px ? a : b));
    return {
      id: pair.id,
      label,
      ambiguous: group.ambiguous,
      height: points[i].h,
      offset,
      virtual: !physical[i],
      degrees:
        physical[i] && axis !== null
          ? degrees(wallDeviation(points[i], points[j], axis))
          : undefined,
    };
  });
  const walls = corners.filter((p) => p.degrees !== undefined);
  return {
    corners,
    worst: walls.length ? walls.reduce((a, b) => (a.degrees! >= b.degrees! ? a : b)) : undefined,
    low: corners.reduce((a, b) => (a.height <= b.height ? a : b)),
    high: corners.reduce((a, b) => (a.height >= b.height ? a : b)),
    farthest: corners.reduce((a, b) => (a.offset.px >= b.offset.px ? a : b)),
  };
}
