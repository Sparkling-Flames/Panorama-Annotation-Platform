import { CLOSURE_EVIDENCE, type Pair, type Ring } from "../model.ts";
import { baselineFor, delta, distance, EPS, hasEdge, isVirtual, project } from "./projection.ts";
import type { Plan, Point3 } from "./projection.ts";

export type Issue = { code: string; ids: string[]; zh: string; en: string };
export function issue(code: string, ids: string[], zh: string, en: string): Issue {
  return { code, ids, zh, en };
}

function invalidCorner(pair: Pair) {
  const { top, bottom } = pair;
  const ids = [pair.id];
  if (bottom.v <= 0.5 + EPS) {
    return issue(
      "horizon",
      ids,
      "请把下端点移到地平线下方。",
      "Move the floor point below the horizon.",
    );
  }
  if (Math.abs(delta(top.u, bottom.u)) >= 0.5 - EPS) {
    return issue(
      "half",
      ids,
      "上下点相隔半周，请核对配对。",
      "Check the pair. Its endpoints are half a turn apart.",
    );
  }
  if (top.v >= bottom.v) {
    return issue(
      "height",
      ids,
      "墙高必须为正，请检查上下端点。",
      "Check the ceiling and floor points. Wall height must be positive.",
    );
  }
  return issue(
    "bounds",
    ids,
    "请将端点移到原图内，避开顶部和底部极点。",
    "Keep both points inside the image and away from the poles.",
  );
}

// Compare angles rather than raw cross products, so small notches are not flattened.
export function turn(a: Plan, b: Plan, c: Plan) {
  const cross = (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x);
  return Math.abs(cross) <= EPS * distance(a, b) * distance(b, c) ? 0 : Math.sign(cross);
}

function within(a: Plan, b: Plan, p: Plan) {
  return (
    p.x >= Math.min(a.x, b.x) - EPS &&
    p.x <= Math.max(a.x, b.x) + EPS &&
    p.z >= Math.min(a.z, b.z) - EPS &&
    p.z <= Math.max(a.z, b.z) + EPS
  );
}

function intersects(a: Plan, b: Plan, c: Plan, d: Plan) {
  const u = turn(a, b, c),
    v = turn(a, b, d);
  const w = turn(c, d, a),
    t = turn(c, d, b);
  return (
    (u * v < 0 && w * t < 0) ||
    (!u && within(a, b, c)) ||
    (!v && within(a, b, d)) ||
    (!w && within(c, d, a)) ||
    (!t && within(c, d, b))
  );
}

function orientation(points: Plan[]) {
  const a = points[0];
  let area = 0,
    scale = 0;
  for (let i = 1; i < points.length - 1; ++i) {
    const b = points[i],
      c = points[i + 1];
    const cross = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
    area += cross;
    scale += Math.abs(cross);
  }
  return Math.abs(area) <= EPS * scale ? 0 : Math.sign(area);
}

const origin = { x: 0, z: 0 };
export function validateRing(ring: Ring): Issue[] {
  const { pairs } = ring;
  const n = pairs.length;
  const issues: Issue[] = [];
  if (n < 3) issues.push(issue("count", [], "至少需要三个墙角。", "Add at least three corners."));
  if (!ring.closed) issues.push(issue("open", [], "请先闭合轮廓。", "Close the outline first."));
  if (ring.closure && !CLOSURE_EVIDENCE.includes(ring.closure.evidence)) {
    issues.push(
      issue(
        "closure",
        [ring.closure.from, ring.closure.to],
        "请选择可见或推测的封口。",
        "Choose a visible or inferred closure.",
      ),
    );
  } else if (ring.closure && !pairs.some((_, i) => isVirtual(ring, i))) {
    issues.push(
      issue(
        "closure",
        [],
        "封口已断开，请重新选择相邻两角。",
        "Select adjacent corners for the opening again.",
      ),
    );
  }
  const points = pairs.map(project);
  const seen = new Set([ring.id]);
  const edges: { i: number; a: Point3; b: Point3 }[] = [];
  pairs.forEach((p, i) => {
    for (const id of [p.id, p.top.id, p.bottom.id]) {
      if (!id || seen.has(id)) {
        issues.push(
          issue(
            "duplicate",
            [p.id],
            "墙角或端点标识缺失或重复。",
            "A corner or point ID is missing or duplicated.",
          ),
        );
      }
      seen.add(id);
    }
    if (p.gapAfter && (ring.closed || i + 1 < n)) {
      issues.push(
        issue(
          "gap",
          [p.id],
          "此处尚未连接，请先补齐缺口。",
          "Reconnect the gap after this corner.",
        ),
      );
    }
    const j = (i + 1) % n;
    const a = points[i],
      b = points[j],
      c = points[(i + 2) % n];
    if (!a) issues.push(invalidCorner(p));
    if (!a || !b || !hasEdge(ring, i)) return;
    if (distance(a, b) <= EPS) {
      issues.push(
        issue(
          "zero",
          [p.id, pairs[j].id],
          "相邻墙角重合，请调整位置。",
          "Separate the overlapping corners.",
        ),
      );
      return;
    }
    if (!isVirtual(ring, i) && !turn(a, origin, b) && within(a, b, origin)) {
      issues.push(
        issue(
          "camera",
          [p.id, pairs[j].id],
          "实体墙穿过相机，请检查角点与点序。",
          "A wall crosses the camera. Check the corners and their order.",
        ),
      );
    }
    if (
      c &&
      hasEdge(ring, j) &&
      !turn(a, b, c) &&
      (b.x - a.x) * (c.x - b.x) + (b.z - a.z) * (c.z - b.z) < 0
    ) {
      issues.push(
        issue(
          "fold",
          [pairs[j].id],
          "相邻墙段折返重叠。",
          "Adjacent walls double back over each other.",
        ),
      );
    }
    edges.push({ i, a, b });
  });
  for (let s = 0; s < edges.length; s++) {
    const { i, a, b } = edges[s];
    for (let t = s + 1; t < edges.length; t++) {
      const { i: j, a: c, b: d } = edges[t];
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (intersects(a, b, c, d)) {
        issues.push(
          issue(
            "intersection",
            [pairs[i].id, pairs[j].id],
            "非相邻墙段相交，请检查点序。",
            "Nonadjacent walls intersect. Check the corner order.",
          ),
        );
      }
    }
  }
  if (n >= 3 && edges.length === n && !orientation(points as Point3[])) {
    issues.push(issue("area", [], "房间未形成有效面积。", "The room has no usable floor area."));
  }
  return issues;
}

export function checkStructure(
  pairs: Pair[],
  before: Point3[],
  after: Point3[],
  gentle: boolean,
): Issue[] {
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
          "规整会改变转向或凹凸，请缩小调整范围或保留原稿。",
          "The corner would turn differently. Narrow the range or keep the original.",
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
    if (distance(c, d) + EPS < (gentle ? 0.75 : 0.5) * baseline) {
      issues.push(
        issue(
          "short",
          ids,
          gentle
            ? "墙长会缩短超过四分之一，已保留原稿。"
            : "墙长会短于人工绘制的一半，请缩小范围或锁定端点。",
          gentle
            ? "Wall would shorten by more than 25%."
            : "A wall would shrink below half its drawn length. Lock the ends or reduce the range.",
        ),
      );
    }
  }
  return issues;
}
