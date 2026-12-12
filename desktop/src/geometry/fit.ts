import type { Endpoint, FitOptions, Pair, Ring, UV } from "../model.ts";
import {
  EPS,
  distance,
  isVirtual,
  project,
  protectedPair,
  unproject,
  updateBaselines,
  wrap,
  type Plan,
} from "./projection.ts";
import { issue, checkStructure, validateRing, type Issue } from "./validation.ts";

import { measure, checkMotion, type Score } from "./displacement.ts";
import { rightAngles } from "./rightAngle.ts";

type FitResult =
  | { ok: true; ring: Ring; angle: number; score: Score; moves: { id: string; distance: number }[] }
  | { ok: false; issues: Issue[] };

const quarter = Math.PI / 2;
const normalize = (angle: number) => (wrap(angle / quarter + 0.5) - 0.5) * quarter;

// All axes differing by 90° are equivalent. Every candidate minimum is the
// weighted mean for one cut through the sorted circular directions. Sweep the
// cuts by adding a quarter-turn to each observation in turn.
function estimateAxis(points: Plan[], eligible: boolean[]) {
  const observations = points
    .flatMap((p, i) => {
      if (!eligible[i]) return [];
      const q = points[(i + 1) % points.length];
      return [{ a: wrap(Math.atan2(q.z - p.z, q.x - p.x) / quarter) * quarter, w: distance(p, q) }];
    })
    .sort((a, b) => a.a - b.a);
  let weight = 0,
    sum = 0,
    squares = 0;
  for (const { a, w } of observations) {
    weight += w;
    sum += a * w;
    squares += a * a * w;
  }

  let best = Infinity,
    angle = 0,
    tie = false;
  for (const { a, w } of observations) {
    const mean = sum / weight;
    const error = squares / weight - mean * mean;
    if (error < best - 1e-12) {
      best = error;
      angle = normalize(mean);
      tie = false;
    } else if (Math.abs(error - best) <= 1e-12 && Math.abs(normalize(angle - mean)) > EPS) {
      tie = true;
    }
    sum += quarter * w;
    squares += quarter * (2 * a + quarter) * w;
  }
  return tie || !observations.length ? null : angle;
}

type Constraint = "x" | "z" | null;

// For one coordinate, connected equalities form runs around the ring.
// Start just past a break so a run wrapping through corner 0 is solved once.
function solve(
  axis: keyof Plan,
  local: Plan[],
  constraints: Constraint[],
  pairs: Pair[],
  weights?: number[],
): Issue | null {
  const cut = constraints.findIndex((key) => key !== axis);
  if (cut === -1) {
    return issue(
      "parallel",
      [],
      "所选主方向会把轮廓压成直线，请换一条基准墙。",
      "This axis would flatten the outline. Pick a different reference wall.",
    );
  }
  const group: number[] = [];
  for (let step = 1; step <= local.length; step++) {
    const i = (cut + step) % local.length;
    group.push(i);
    if (constraints[i] === axis) continue;
    if (group.length > 1) {
      const locked = group.filter((j) => pairs[j].locked);
      const level = locked.length
        ? local[locked[0]][axis]
        : group.reduce((s, j) => s + local[j][axis] * (weights?.[j] ?? 1), 0) /
          group.reduce((s, j) => s + (weights?.[j] ?? 1), 0);
      if (locked.some((j) => Math.abs(local[j][axis] - level) > EPS)) {
        return issue(
          "locked",
          locked.map((j) => pairs[j].id),
          "锁定的角无法同时满足方向约束，请更换范围或基准墙。",
          "Locked corners conflict. Adjust the range or reference wall.",
        );
      }
      for (const j of group) {
        if (!pairs[j].locked) local[j][axis] = level;
      }
    }
    group.length = 0;
  }
  return null;
}

function failure(problem: Issue): FitResult {
  return { ok: false, issues: [problem] };
}

function better(a: Score, b: Score) {
  return (a.fraction - b.fraction || a.maximum - b.maximum || a.total - b.total) < 0;
}

function prepare(input: Ring, options: FitOptions) {
  const needsLengths =
    input.pairs.some((p) => p.baseline === undefined) &&
    input.pairs.some((p) => p.top.source === "manual" || p.bottom.source === "manual");
  const ring = needsLengths ? updateBaselines(input, input) : input;
  const { pairs } = ring;
  const before = pairs.map((p) => project(p)!);
  const straighten = options.method === "straighten";
  const bounds = options.method ? measure(pairs, before, straighten) : undefined;
  const permanent = ring.closure
    ? pairs.map((p) => (protectedPair(ring, p.id) ? { ...p, locked: true } : p))
    : pairs;
  const n = pairs.length;
  const eligible = permanent.map((p, i) => !(p.locked && permanent[(i + 1) % n].locked));
  const fixed = bounds
    ? permanent.map((p, i) =>
        bounds.limits[i] === 0 || options.keep === p.id ? { ...p, locked: true } : p,
      )
    : permanent;
  // Gentle fallbacks keep the same axes. Full-room search starts from all usable walls.
  const reliable = bounds?.near.map((near, i) => near && eligible[i] && eligible[(i + n - 1) % n]);
  const axes =
    !straighten && reliable?.some(Boolean)
      ? eligible.map((_, i) => reliable[i] || reliable[(i + 1) % n])
      : eligible;
  // Two immovable ends of a participating wall determine an exact direction.
  // A sampled axis would generally miss it, even for a simple rectangle.
  const ref = straighten
    ? fixed.findIndex((p, i) => eligible[i] && p.locked && fixed[(i + 1) % n].locked)
    : pairs.findIndex((p) => p.id === options.axis);
  const a = before[ref],
    b = before[(ref + 1) % n];
  const angle =
    options.axis === undefined && ref < 0
      ? estimateAxis(before, axes)
      : !a || isVirtual(ring, ref)
        ? null
        : normalize(Math.atan2(b.z - a.z, b.x - a.x));
  return { ring, before, bounds, eligible, fixed, angle, anchored: ref >= 0 };
}
type Frame = ReturnType<typeof prepare>;

function adjust(point: Endpoint, uv: UV): Endpoint {
  const next = { ...point, ...uv, source: "assist" as const };
  if (point.source === "manual") next.manual = { u: point.u, v: point.v };
  return next;
}

function finish({ ring, before, bounds }: Frame, positions: Plan[], angle: number): FitResult {
  const moves: { id: string; distance: number }[] = [];
  const output = ring.pairs.map((pair, i) => {
    const p = positions[i],
      shift = distance(before[i], p);
    if (shift <= EPS) return pair;
    const { top, bottom } = unproject(p.x, p.z, before[i].h);
    moves.push({ id: pair.id, distance: shift });
    return { ...pair, top: adjust(pair.top, top), bottom: adjust(pair.bottom, bottom) };
  });
  if (!moves.length)
    return failure(
      issue("unchanged", [], "所选墙面已对齐，无需移动。", "Selected walls are already aligned."),
    );
  const candidate = { ...ring, pairs: output };
  const after = output.map(project);
  if (!after.every((p) => p !== null)) return { ok: false, issues: validateRing(candidate) };
  const issues = checkStructure(ring.pairs, before, after, !!bounds);
  if (issues.length) return { ok: false, issues };
  const score = checkMotion(ring, before, output, after, bounds);
  if ("code" in score) return failure(score);
  const invalid = validateRing(candidate);
  return invalid.length
    ? { ok: false, issues: invalid }
    : { ok: true, ring: candidate, angle, moves, score };
}

function singleCorner(frame: Frame, i: number): FitResult {
  const { ring, fixed, before } = frame;
  const prev = (i + before.length - 1) % before.length;
  const points =
    i >= 0 && !fixed[i].locked && !isVirtual(ring, i) && !isVirtual(ring, prev)
      ? rightAngles(before, i)
      : [];
  const unavailable = () =>
    failure(
      issue(
        "right",
        i < 0 ? [] : [fixed[i].id],
        "沿这个角的视线找不到唯一安全的直角位置，已保留原稿。",
        "No unique safe right angle along this camera ray.",
      ),
    );
  const options = points.map((p) =>
    finish(
      frame,
      before.with(i, p),
      normalize(Math.atan2(p.z - before[prev].z, p.x - before[prev].x)),
    ),
  );
  const [a, b] = options.filter((result) => result.ok);
  if (!a) return options[0] ?? unavailable();
  if (!b) return a;
  if (Math.abs(a.score.maximum - b.score.maximum) <= EPS) return unavailable();
  return better(a.score, b.score) ? a : b;
}

function solveRange(frame: Frame, options: FitOptions): FitResult {
  const { ring, before, angle, eligible } = frame;
  const { pairs } = ring,
    n = pairs.length;
  const fixed = frame.fixed.slice();
  const limits = frame.bounds?.limits;
  const requested = options.edges && new Set(options.edges);
  const selected = requested
    ? pairs.map((p, i) => requested.has(p.id) && !isVirtual(ring, i))
    : eligible;
  const count = selected.filter(Boolean).length;
  const runs = selected.filter((v, i) => v && !selected[(i + n - 1) % n]).length;
  if (!count || (requested && (runs > 1 || count !== options.edges!.length))) {
    return failure(
      issue(
        "selection",
        [],
        "请选择一段连续墙面，或解除部分锁定。",
        "Select a continuous run of walls or unlock some corners.",
      ),
    );
  }

  if (options.method === "right") {
    const i = pairs.findIndex((p) => p.id === options.edges?.[1]);
    return singleCorner(
      frame,
      options.edges?.length === 2 && i >= 0 && options.edges[0] === pairs.at(i - 1)?.id ? i : -1,
    );
  }
  if (angle === null) {
    return failure(
      options.axis !== undefined
        ? issue("axis", [], "原基准墙已变化，请重新选择。", "Select a reference wall again.")
        : issue(
            "ambiguous",
            [],
            "存在多组同等合适的主方向，请指定基准墙。",
            "Several directions fit equally well. Pick a reference wall.",
          ),
    );
  }
  const cos = Math.cos(angle),
    sin = Math.sin(angle);
  const local = before.map(({ x, z }) => ({ x: x * cos + z * sin, z: z * cos - x * sin }));
  const constraints: Constraint[] = [];
  const maxDegrees = options.method === "straighten" ? 30 : 15;
  const maxSlope = Math.sin((maxDegrees * Math.PI) / 180);
  for (let i = 0; i < n; i++) {
    const a = local[i],
      b = local[(i + 1) % n];
    const dx = Math.abs(b.x - a.x),
      dz = Math.abs(b.z - a.z);
    // Do not transfer a correction to the ends of a visibly oblique wall.
    if (limits && !isVirtual(ring, i) && Math.min(dx, dz) > maxSlope * distance(a, b)) {
      const j = (i + 1) % n;
      if (selected[i])
        return failure(
          issue(
            "oblique",
            [pairs[i].id, pairs[j].id],
            `这段墙偏离主方向超过 ${maxDegrees}°，保留两端原位。`,
            `This wall is more than ${maxDegrees}° off axis. Both ends stay fixed.`,
          ),
        );
      fixed[i] = { ...fixed[i], locked: true };
      fixed[j] = { ...fixed[j], locked: true };
    }
    if (!selected[i]) {
      constraints.push(null);
      continue;
    }
    if (Math.abs(dx - dz) <= EPS * distance(a, b)) {
      return failure(
        issue(
          "diagonal",
          [pairs[i].id, pairs[(i + 1) % n].id],
          "该墙与两个主方向均成 45°，请换基准或锁住两端。",
          "The wall is 45° to both axes. Change the reference or lock both ends.",
        ),
      );
    }
    constraints.push(dx > dz ? "z" : "x");
  }
  const attempt = (weights?: number[]) => {
    const coords = local.map((p) => ({ ...p }));
    const conflict =
      solve("x", coords, constraints, fixed, weights) ??
      solve("z", coords, constraints, fixed, weights);
    if (conflict) return failure(conflict);
    return finish(
      frame,
      coords.map((p, i) =>
        !fixed[i].locked && (selected[i] || selected[(i + n - 1) % n])
          ? { x: p.x * cos - p.z * sin, z: p.z * cos + p.x * sin }
          : before[i],
      ),
      angle,
    );
  };
  const equal = attempt();
  if (!limits) return equal;
  // At equal metric displacement a near corner moves farther on the image.
  // Inverse budgets balance two endpoints. Squared weights protect the most
  // sensitive ones. Compare all three candidates after reprojection.
  const weights = before.map(({ x, z }, i) => 1 / (Math.hypot(x, z) * (limits[i] || 1)));
  let best = equal;
  for (const trial of [attempt(weights), attempt(weights.map((w) => w * w))]) {
    if (trial.ok && (!best.ok || better(trial.score, best.score))) best = trial;
  }
  return best;
}

export function fit(ring: Ring, options: FitOptions = {}): FitResult {
  const issues = validateRing(ring);
  if (issues.length) return { ok: false, issues };
  const frame = prepare(ring, options);
  let best = solveRange(frame, options);
  if (options.method !== "straighten" || frame.anchored || frame.angle === null) return best;
  // A small rotation can save a short return or spare an already accurate corner.
  // Every trial starts at the same observations, never at the previous solution.
  for (let step = -16; step <= 16; step++) {
    if (!step) continue;
    const angle = normalize(frame.angle + (step * Math.PI) / 720);
    const trial = solveRange({ ...frame, angle }, options);
    if (trial.ok && (!best.ok || better(trial.score, best.score))) best = trial;
  }
  return best;
}

// Replay uses fit on the recorded range. Only gentle can fall back to fewer walls.
export function suggest(
  ring: Ring,
  options: FitOptions,
): { result: FitResult; options: FitOptions; singles?: number[] } {
  // Unmarked options are legacy only when replayed via fit. New requests are always bounded.
  if (!options.method) options = { ...options, method: "range" };
  if (options.method !== "gentle" || options.edges || !ring.closed)
    return { result: fit(ring, options), options };
  const issues = validateRing(ring);
  if (issues.length) return { result: { ok: false, issues }, options };
  const frame = prepare(ring, options);
  const result = solveRange(frame, options);
  if (result.ok) return { result, options };
  const { pairs } = ring;
  let best: { result: FitResult & { ok: true }; options: FitOptions } | undefined;
  for (const [i, p] of pairs.entries()) {
    if (options.keep && options.keep !== p.id) continue;
    const j = (i + pairs.length - 1) % pairs.length;
    if (isVirtual(ring, j) || isVirtual(ring, i)) continue;
    const trial = { ...options, edges: [pairs[j].id, p.id] };
    const next = solveRange(frame, trial);
    if (options.keep) return { result: next, options: trial };
    if (next.ok && (!best || better(next.score, best.result.score)))
      best = { result: next, options: trial };
  }
  if (best) return best;
  if (options.keep || options.axis) return { result, options };
  // The worker can explicitly open one of these. Listing a number is not a preview.
  const singles = pairs.flatMap((_, i) => (singleCorner(frame, i).ok ? [i] : []));
  return { result, options, singles };
}
