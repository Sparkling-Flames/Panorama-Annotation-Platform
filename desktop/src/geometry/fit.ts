import type { FitOptions, Pair, Ring } from "../model.ts";
import {
  EPS,
  baselineFor,
  distance,
  isVirtual,
  project,
  protectedPair,
  unproject,
  updateBaselines,
  wrap,
  type Plan,
  type Point3,
} from "./projection.ts";
import { issue, orientation, turn, validateRing, type Issue } from "./validation.ts";

export type FitResult =
  | { ok: true; ring: Ring; angle: number; moves: { id: string; distance: number }[] }
  | { ok: false; issues: Issue[] };

const quarter = Math.PI / 2;
const origin = { x: 0, z: 0 };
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
        : group.reduce((s, j) => s + local[j][axis], 0) / group.length;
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

function guards(pairs: Pair[], before: Point3[], after: Point3[]): Issue[] {
  const n = pairs.length;
  const issues: Issue[] = [];
  if (orientation(before) !== orientation(after)) {
    issues.push(
      issue(
        "orientation",
        [],
        "规整会翻转轮廓方向，请缩小范围。",
        "The outline would flip. Select fewer walls.",
      ),
    );
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n,
      k = (i + n - 1) % n;
    const a = before[i],
      b = before[j],
      c = after[i],
      d = after[j];
    const ids = [pairs[i].id, pairs[j].id];
    if (turn(before[k], a, b) !== turn(after[k], c, d)) {
      issues.push(
        issue(
          "turn",
          [pairs[i].id],
          "规整会改变该角的转向或凹凸，请锁定此角或调整范围。",
          "The corner would turn differently. Lock it or adjust the selection.",
        ),
      );
    }
    if (distance(a, c) <= EPS && distance(b, d) <= EPS) continue;
    const sign = turn(a, origin, b);
    if (sign && sign !== turn(c, origin, d)) {
      issues.push(
        issue(
          "azimuth",
          ids,
          "相邻墙在全景中会消失或反向，请检查墙段。",
          "A wall would collapse or reverse in the panorama.",
        ),
      );
    }
    const baseline = baselineFor(pairs[i], pairs[j]) ?? distance(a, b);
    if (distance(c, d) + EPS < 0.5 * baseline) {
      issues.push(
        issue(
          "short",
          ids,
          "墙长会短于人工绘制的一半，请缩小范围或锁定端点。",
          "A wall would shrink below half its drawn length. Lock the ends or reduce the range.",
        ),
      );
    }
  }
  return issues;
}

function failure(problem: Issue): FitResult {
  return { ok: false, issues: [problem] };
}

export function fit(ring: Ring, options: FitOptions = {}): FitResult {
  const issues = validateRing(ring);
  if (issues.length) return { ok: false, issues };
  const needsManualLengths =
    ring.pairs.some((p) => p.baseline === undefined) &&
    ring.pairs.some((p) => p.top.source === "manual" || p.bottom.source === "manual");
  const { pairs } = needsManualLengths ? updateBaselines(ring, ring) : ring;
  const n = pairs.length;
  const before = pairs.map((p) => project(p)!);
  // Solve with temporary locks. The user's explicit locks and clicks stay untouched.
  const fixed = ring.closure
    ? pairs.map((p) => (protectedPair(ring, p.id) ? { ...p, locked: true } : p))
    : pairs;
  const eligible = fixed.map((p, i) => !(p.locked && fixed[(i + 1) % n].locked));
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
  let angle: number;
  if (options.axis !== undefined) {
    const i = pairs.findIndex((p) => p.id === options.axis);
    if (i < 0 || isVirtual(ring, i))
      return failure(
        issue("axis", [], "原基准墙已变化，请重新选择。", "Select a reference wall again."),
      );
    const a = before[i],
      b = before[(i + 1) % n];
    angle = normalize(Math.atan2(b.z - a.z, b.x - a.x));
  } else {
    const estimated = estimateAxis(before, eligible);
    if (estimated === null) {
      return failure(
        issue(
          "ambiguous",
          [],
          "存在多组同等合适的主方向，请指定基准墙。",
          "Several directions fit equally well. Pick a reference wall.",
        ),
      );
    }
    angle = estimated;
  }

  const cos = Math.cos(angle),
    sin = Math.sin(angle);
  const local = before.map(({ x, z }) => ({ x: x * cos + z * sin, z: z * cos - x * sin }));
  const constraints: Constraint[] = [];
  for (let i = 0; i < n; i++) {
    if (!selected[i]) {
      constraints.push(null);
      continue;
    }
    const a = local[i],
      b = local[(i + 1) % n];
    const dx = Math.abs(b.x - a.x),
      dz = Math.abs(b.z - a.z);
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
  const conflict = solve("x", local, constraints, fixed) ?? solve("z", local, constraints, fixed);
  if (conflict) return failure(conflict);

  const moves: { id: string; distance: number }[] = [];
  const output = pairs.map((pair, i) => {
    if (fixed[i].locked || !(selected[i] || selected[(i + n - 1) % n])) return pair;
    const p = local[i],
      x = p.x * cos - p.z * sin,
      z = p.z * cos + p.x * sin;
    const shift = distance(before[i], { x, z });
    if (shift <= EPS) return pair;
    const { top, bottom } = unproject(x, z, before[i].h);
    moves.push({ id: pair.id, distance: shift });
    return {
      ...pair,
      top: { ...pair.top, ...top, source: "assist" as const },
      bottom: { ...pair.bottom, ...bottom, source: "assist" as const },
    };
  });
  if (!moves.length) {
    return failure(
      issue("unchanged", [], "所选墙面已对齐，无需移动。", "Selected walls are already aligned."),
    );
  }
  const candidate = { ...ring, pairs: output };
  const invalid = validateRing(candidate);
  if (invalid.length) return { ok: false, issues: invalid };
  const violations = guards(
    pairs,
    before,
    output.map((p) => project(p)!),
  );
  return violations.length
    ? { ok: false, issues: violations }
    : { ok: true, ring: candidate, angle, moves };
}
