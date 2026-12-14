import type { Preview, Ring } from "../model.ts";
import { hasEdge, isVirtual, project, protectedPair, type Point3 } from "../geometry/index.ts";
import { cornerAngle } from "../geometry/displacement.ts";
import { wallDeviation } from "../geometry/axes.ts";
import { EPS, distance } from "../geometry/projection.ts";

export function edgeName(ring: Ring, i: number) {
  return i + 1 + "–" + (((i + 1) % ring.pairs.length) + 1);
}

export function degrees(angle: number) {
  return (angle * 180) / Math.PI;
}

// Directions repeat every quarter turn. Never re-estimate the axes from the output.
function deviation(points: (Point3 | null)[], i: number, angle: number) {
  const a = points[i],
    b = points[(i + 1) % points.length];
  if (!a || !b || distance(a, b) <= EPS) return null;
  return degrees(wallDeviation(a, b, angle));
}

export function compareFit({ input, output, angle, options }: Preview) {
  const before = input.pairs.map(project);
  const after = output.pairs.map(project);
  const moved = before.map((p, i) =>
    p && after[i] ? (options.level ? Math.abs(p.h - after[i].h) : distance(p, after[i])) : 0,
  );
  const moves = input.pairs.flatMap(({ id }, i) =>
    moved[i] > EPS ? [{ id, number: i + 1, shift: moved[i] }] : [],
  );
  const selected = options.edges && new Set(options.edges);
  const walls = input.pairs.flatMap(({ id }, i) => {
    if (!hasEdge(input, i) || isVirtual(input, i)) return [];
    const next = (i + 1) % input.pairs.length;
    const fixed = protectedPair(input, id) && protectedPair(input, input.pairs[next].id);
    // Explicit runs constrain every selected wall. Whole-room fits skip fixed walls.
    const fitted = selected ? selected.has(id) : !fixed;
    return [
      {
        id,
        name: edgeName(input, i),
        before: deviation(before, i, angle),
        after: deviation(after, i, angle),
        fitted,
        fixed,
        moved: moved[i] > EPS || moved[next] > EPS,
      },
    ];
  });
  const joint =
    options.method === "right" && moves.length === 1
      ? cornerAngle(before, moves[0].number - 1)
      : null;
  return { walls, moves, joint };
}
