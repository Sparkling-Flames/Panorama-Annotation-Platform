import type { Endpoint, Pair, Ring, UV } from "../model.ts";
import { delta, distance, EPS, isVirtual, project, type Point3 } from "./projection.ts";
import { issue, type Issue } from "./validation.ts";

// Compare both endpoints on the original equirectangular image, not in screen pixels.
export function largestShift(a: Pair, b: Pair, width: number) {
  const change = (p: UV, q: UV) => width * Math.hypot(delta(p.u, q.u), (q.v - p.v) / 2);
  const top = change(a.top, b.top),
    bottom = change(a.bottom, b.bottom);
  return { px: Math.max(top, bottom), part: top > bottom ? ("top" as const) : ("bottom" as const) };
}

export function imageShift(a: Pair, b: Pair, width: number) {
  return largestShift(a, b, width).px;
}

function observation(p: Endpoint) {
  return p.source === "assist" ? (p.manual ?? p.original) : p;
}

function observed(pair: Pair): Pair {
  return {
    ...pair,
    top: { ...pair.top, ...observation(pair.top) },
    bottom: { ...pair.bottom, ...observation(pair.bottom) },
  };
}

function widthLost(before: Pair[], after: Pair[], i: number) {
  const j = (i + 1) % before.length;
  return (["top", "bottom"] as const).some((side) => {
    const span = (p: Pair[]) => delta(p[i][side].u, p[j][side].u);
    const was = span(before),
      now = span(after);
    return Math.abs(was) > EPS && Math.sign(was) * now + EPS < 0.75 * Math.abs(was);
  });
}

// The smaller angle between BA and BC gives equal protection to a recess
// and an outward turn. Limits use a 2048-wide reference, independent of zoom.
export function cornerAngle(points: (Point3 | null)[], i: number) {
  const n = points.length,
    a = points[(i + n - 1) % n],
    b = points[i],
    c = points[(i + 1) % n];
  if (!a || !b || !c || distance(a, b) <= EPS || distance(b, c) <= EPS) return null;
  const dot = (a.x - b.x) * (c.x - b.x) + (a.z - b.z) * (c.z - b.z);
  const cosine = dot / (distance(a, b) * distance(b, c));
  if (Math.abs(cosine) <= EPS) return 90;
  return (Math.acos(Math.min(1, Math.max(-1, cosine))) * 180) / Math.PI;
}

function angleError(points: (Point3 | null)[], i: number) {
  const angle = cornerAngle(points, i);
  return angle === null ? Infinity : Math.abs(90 - angle);
}

const NEAR_RIGHT = 3;
function allowance(error: number, straighten: boolean) {
  if (error === 0) return 0;
  return straighten ? Math.min(32, 24 + 2 * error) : Math.min(8, 2 + 2 * error);
}

// Perpendicular distance to the line through the two neighbours. Counting
// vertices alone misses a bend that is almost straightened by a small edit.
function bend(points: (Point3 | null)[], i: number) {
  const a = points.at(i - 1),
    b = points[i],
    c = points[(i + 1) % points.length];
  if (!a || !b || !c || distance(a, c) <= EPS) return 0;
  return Math.abs((a.x - b.x) * (c.z - b.z) - (a.z - b.z) * (c.x - b.x)) / distance(a, c);
}

export function measure(pairs: Pair[], before: Point3[], straighten = false) {
  const original = pairs.map(observed);
  const measured = original.map(project);
  const errors = before.map((_, i) => angleError(before, i));
  const limits = errors.map((e, i) => allowance(Math.min(e, angleError(measured, i)), straighten));
  return { original, measured, limits, errors, near: errors.map((e) => e < NEAR_RIGHT) };
}

export type Score = { fraction: number; maximum: number; total: number };

export function checkMotion(
  ring: Ring,
  before: Point3[],
  output: Pair[],
  after: Point3[],
  bounds?: ReturnType<typeof measure>,
): Score | Issue {
  const score = { fraction: 0, maximum: 0, total: 0 };
  if (!bounds) return score;
  const { pairs } = ring,
    n = pairs.length;
  const { original, measured, limits, errors, near } = bounds;
  let net = 0;
  for (const [i, q] of output.entries()) {
    const j = (i + 1) % n,
      k = (i + n - 1) % n;
    const changed = pairs[i] !== q;
    const touched = changed || pairs[j] !== output[j];
    if (!touched && pairs[k] === output[k]) continue;
    const ref = measured[i] ?? before[i];
    if (changed && Math.max(distance(before[i], after[i]), distance(ref, after[i])) > 0.25 + EPS)
      return issue(
        "depth",
        [q.id],
        "地面位移会超过相机高度的四分之一，已保留原稿。",
        "Floor shift exceeds one quarter of the camera height.",
      );
    if (!isVirtual(ring, i) && !isVirtual(ring, k)) {
      const next = angleError(after, i),
        prior = errors[i];
      if ((prior === 0 && next !== 0) || (near[i] && next >= NEAR_RIGHT))
        return issue(
          "aligned",
          [q.id],
          "会带偏相邻墙角，已保留原稿。",
          "This would disturb a neighbouring corner.",
        );
      net += next - prior;
      if (bend(after, i) + EPS < 0.75 * bend(measured, i))
        return issue(
          "bend",
          [q.id],
          "此处转折会变浅超过四分之一，已保留原稿。",
          "This bend would lose more than 25% of its depth.",
        );
    }
    if (touched && widthLost(original, output, i))
      return issue(
        "width",
        [q.id, pairs[j].id],
        "这段墙在照片上会缩窄超过四分之一，已保留原稿。",
        "This wall would narrow by over 25% in the photo.",
      );
    if (!changed) continue;
    const moved = Math.max(imageShift(original[i], q, 2048), imageShift(pairs[i], q, 2048));
    if (moved > limits[i] + EPS)
      return issue(
        "shift",
        [q.id],
        "这个角会偏离原位过多，已保留原稿。",
        "This corner would move too far from its observation.",
      );
    score.fraction = Math.max(score.fraction, moved / limits[i]);
    score.maximum = Math.max(score.maximum, moved);
    score.total += moved * moved;
  }
  return net > EPS
    ? issue(
        "transfer",
        [],
        "邻角的偏差增幅超过本次改善，已保留原稿。",
        "Neighbouring angles would lose more than this adjustment gains.",
      )
    : score;
}
