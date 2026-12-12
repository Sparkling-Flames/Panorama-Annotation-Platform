import { delta, isVirtual, validateRing, wrap, type Issue } from "../geometry/index.ts";
import { issue } from "../geometry/validation.ts";
import type { Ring } from "../model.ts";
import type { Row } from "../project/rows.ts";
import { algorithm, clusters, distance } from "./matching.ts";
import { selectTeam } from "./selection.ts";
import type { Adjustment, Comparison, Corner, Filter, Member, Wall } from "./types.ts";

export type * from "./types.ts";

function median(values: number[]) {
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

function aggregate(id: string, members: Member[], N: number): Corner {
  const scores = members.map((m) => members.reduce((sum, p) => sum + distance(m, p, true), 0));
  const best = Math.min(...scores);
  const anchors = members.filter((_, i) => scores[i] <= best + 1e-9);
  const anchor = anchors[0];
  const group: Corner = {
    id,
    members,
    selected: members.length >= algorithm.supportFraction * N,
    ambiguous: members.some((m) => m.ambiguous),
    anchorRecordId: anchor.recordId,
    anchorTie: anchors.length > 1,
  };
  const offsets = members.map((m) => delta(anchor.u, m.u));
  if (Math.max(...offsets) - Math.min(...offsets) >= 0.5 - 1e-12)
    return { ...group, ambiguous: true };
  const u = wrap(anchor.u + median(offsets));
  function endpoint(side: "top" | "bottom") {
    const v = median(members.map((m) => m.pair[side].v));
    return { id: id + "-" + side, u, v, original: { u, v }, source: "consensus" as const };
  }
  group.pair = { id, top: endpoint("top"), bottom: endpoint("bottom") };
  return group;
}

export function wall(c: Pick<Comparison, "groups" | "inputs">, a: string, b: string): Wall {
  const left = c.groups.find((g) => g.id === a),
    right = c.groups.find((g) => g.id === b);
  if (!left || !right || left === right)
    throw new Error("请选择两个角组 / Choose two distinct corners");
  const A = new Map(left.members.map((m) => [m.recordId, m]));
  const B = new Map(right.members.map((m) => [m.recordId, m]));
  const result: Wall = {
    a,
    b,
    aSupport: [],
    bSupport: [],
    both: [],
    direct: [],
    virtual: [],
    people: [],
  };
  for (const { recordId, participantId, ring } of c.inputs) {
    const x = A.get(recordId),
      y = B.get(recordId);
    let kind: Wall["people"][number]["kind"] = x ? "only-a" : y ? "only-b" : "neither";
    if (x) result.aSupport.push(participantId);
    if (y) result.bSupport.push(participantId);
    if (x && y) {
      result.both.push(participantId);
      const n = ring.pairs.length;
      const start =
        (x.index + 1) % n === y.index ? x.index : (y.index + 1) % n === x.index ? y.index : -1;
      if (start === -1) kind = "intervening";
      else {
        kind = isVirtual(ring, start) ? "virtual" : "direct";
        result[kind].push(participantId);
      }
    }
    result.people.push({ participantId, kind, ambiguous: !!(x?.ambiguous || y?.ambiguous) });
  }
  return result;
}

function consistent(base: string[], sequence: string[]) {
  const common = new Set(sequence);
  const expected = base.filter((id) => common.has(id));
  const n = expected.length,
    start = expected.indexOf(sequence[0]);
  return [1, -1].some((step) =>
    sequence.every((id, i) => expected[(start + i * step + n) % n] === id),
  );
}

function opening(c: Comparison): Ring["closure"] {
  const marked = c.inputs.filter(({ ring }) => ring.closure);
  if (!marked.length) return;
  const dropped = c.groups.filter(
    (g) =>
      !g.selected &&
      g.members.some((m) =>
        marked.some(
          ({ recordId, ring }) =>
            recordId === m.recordId &&
            (ring.closure!.from === m.pair.id || ring.closure!.to === m.pair.id),
        ),
      ),
  );
  if (dropped.length) {
    c.issues.push(
      issue(
        "closure-endpoint",
        dropped.map((g) => g.id),
        "封口端点落选，请核对原答。",
        "An opening endpoint was not selected.",
      ),
    );
    return;
  }
  const edges = c.walls.filter((w) => w.virtual.length);
  const edge = edges[0];
  if (edges.length !== 1 || edge.virtual.length !== marked.length) {
    c.issues.push(
      issue(
        "closure-order",
        edges.flatMap((w) => [w.a, w.b]),
        "各份封口无法对应到同一条相邻边。",
        "Openings do not map to one adjacent edge.",
      ),
    );
    return;
  }
  if (edge.direct.length || edge.people.some((p) => p.kind === "virtual" && p.ambiguous)) {
    c.issues.push(
      issue(
        "closure-conflict",
        [edge.a, edge.b],
        "封口与实体墙冲突或端点对应不明。",
        "Conflicting wall labels or ambiguous opening endpoints.",
      ),
    );
    return;
  }
  return {
    groupId: marked[0].ring.closure!.groupId,
    from: edge.a,
    to: edge.b,
    evidence: marked.some(({ ring }) => ring.closure!.evidence === "inferred")
      ? "inferred"
      : "visible",
  };
}

type Team = Pick<Comparison, keyof ReturnType<typeof selectTeam>>;
function assemble(team: Team, groups: Corner[], adjustments?: Adjustment[]): Comparison {
  const issues: Issue[] = [];
  const { projectId, assetId, taskId, policy, space, filter, N, inputs, excluded } = team;
  const c: Comparison = {
    projectId,
    assetId,
    taskId,
    policy,
    space,
    filter,
    N,
    inputs,
    excluded,
    groups,
    algorithm: { ...algorithm },
    order: [],
    issues,
    walls: [],
    source: adjustments ? "adjusted" : "algorithm",
    adjustments,
  };
  const selected = groups.filter((g) => g.selected);
  if (team.N < algorithm.minimumPeople) {
    issues.push(
      issue(
        "participants",
        [],
        "有效人数不足三人，仅对照个人答卷。",
        "Fewer than three eligible replies. Individual comparison only.",
      ),
    );
    return c;
  }
  if (selected.length < 4) {
    issues.push(issue("corners", [], "入选角不足四个。", "Fewer than four selected corners."));
    return c;
  }
  const sequences = team.inputs.map(({ recordId }) =>
    selected
      .flatMap(({ id, members }) => {
        const m = members.find((p) => p.recordId === recordId);
        return m ? [{ id, index: m.index }] : [];
      })
      .sort((a, b) => a.index - b.index)
      .map((m) => m.id),
  );
  const order = sequences.find((s) => s.length === selected.length);
  if (!order) {
    issues.push(
      issue(
        "coverage",
        [],
        "无人覆盖全部入选角，环序待核。",
        "No reply covers every selected corner.",
      ),
    );
    return c;
  }
  if (!sequences.every((s) => consistent(order, s))) {
    issues.push(issue("order", [], "共同角的环序不一致。", "Conflicting order on shared corners."));
    return c;
  }
  c.order = order;
  c.walls = order.map((id, i) => wall(c, id, order[(i + 1) % order.length]));
  const closure = opening(c);
  const missing = selected.filter((g) => !g.pair);
  if (missing.length) {
    issues.push(
      issue(
        "position",
        missing.map((g) => g.id),
        "水平展开达到半周，角位置不明。",
        "Corner samples span at least half a turn.",
      ),
    );
  }
  if (issues.length) return c;
  const ring: Ring = {
    id: "consensus",
    closed: true,
    pairs: order.map((id) => selected.find((g) => g.id === id)!.pair!),
    ...(closure ? { closure } : {}),
  };
  issues.push(...validateRing(ring));
  if (!issues.length) c.ring = ring;
  return c;
}

export function compare(rows: Row[], taskId: string, filter: Filter = {}): Comparison {
  const team = selectTeam(rows, taskId, filter);
  const groups =
    team.N < algorithm.minimumPeople
      ? []
      : clusters(team.inputs).map((members, i) => aggregate("c" + (i + 1), members, team.N));
  return assemble(team, groups);
}

export function adjust(original: Comparison, edits: Adjustment[]): Comparison {
  const copy = structuredClone(original);
  const groups = new Map(copy.groups.map((g) => [g.id, g.members]));
  const history = copy.adjustments ?? [];
  for (const [step, { recordId, pairId, to }] of edits.entries()) {
    const source = [...groups.values()].find((list) =>
      list.some((m) => m.recordId === recordId && m.pair.id === pairId),
    );
    if (!source || (to !== null && !groups.has(to)))
      throw new Error("未找到原点或角组 / Unknown point or group");
    const index = source.findIndex((m) => m.recordId === recordId && m.pair.id === pairId);
    const [member] = source.splice(index, 1);
    // Split IDs depend only on edit history, so a saved chain replays identically
    // even if later edits move the same point or empty an earlier group.
    if (to === null) {
      groups.set("e" + (history.length + step + 1), [member]);
    } else groups.get(to)!.push(member);
  }
  const rank = new Map(copy.inputs.map((p, i) => [p.recordId, i]));
  const revised: Corner[] = [];
  for (const [id, members] of groups) {
    if (!members.length) continue;
    if (new Set(members.map((m) => m.participantId)).size !== members.length)
      throw new Error("同一人在同一角只能投一票 / A participant cannot vote twice at a corner");
    members.sort((a, b) => rank.get(a.recordId)! - rank.get(b.recordId)!);
    revised.push(aggregate(id, members, copy.N));
  }
  return assemble(copy, revised, [...history, ...structuredClone(edits)]);
}
