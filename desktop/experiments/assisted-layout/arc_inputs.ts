/** Evidence for the lab's spherical wall study. No writes, scores or references. */
import type { Row } from "../../src/contracts.ts";
import type { Pair, Ring, Endpoint, Preview } from "../../src/model.ts";
import type { Input } from "../../src/consensus/index.ts";
import { hasEdge, isVirtual, project, delta } from "../../src/geometry/projection.ts";
import { methodsByTask } from "../../src/project/method.ts";
import {
  active,
  assisted,
  evidence,
  historiesByRecord,
  manualPair,
  toolActivity,
} from "./evidence.ts";
import { prepareTeam, snapshotFor, type Mode } from "./experiment.ts";
import { correspondence, matchingInputs, reassign } from "./votes.ts";
import { ballotTrace } from "./ballot_trace.ts";

export const DEVELOPMENT = [
  "7y3sRwLe3Va",
  "B6ByNegPMKs",
  "S9hNv5qa7GM",
  "UwV83HsGsw3",
  "VFuaQ6m2Qom",
  "X7HyMhZNoso",
  "e9zR4mvMWw7",
  "jtcxE69GiFV",
  "pRbA3pwrgk9",
  "q9vSo1VnCiC",
  "rPc6DW4iMge",
  "uNb9QFRL6hY",
  "wc2JMjhGNzB",
  "yqstnuAEVhm",
];
export function buildingSplit(all: string[], dev: string[]) {
  const development = [...new Set(dev)].sort();
  if (development.length !== dev.length || dev.some((k) => !all.includes(k)))
    throw Error("Mismatched building list");
  return { development, reserved: [...new Set(all)].filter((k) => !dev.includes(k)).sort() };
}

// Use the same assignment roster across both panels, independent of outcomes or
// previous suggestions. A deterministic permutation followed by two complementary sets.
export function cohortsFor(assigned: string[]) {
  const people = [...new Set(assigned)].sort();
  let seed = 20261213;
  for (let i = people.length - 1; i > 0; i--) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const j = Math.floor(((i + 1) * seed) / 4294967296);
    [people[i], people[j]] = [people[j], people[i]];
  }
  const mid = Math.ceil(people.length / 2);
  return [new Set(people.slice(0, mid)), new Set(people.slice(mid))] as const;
}

const same = (a: Endpoint, b: Endpoint) =>
  a.id === b.id &&
  a.source === b.source &&
  ["manual", "click"].includes(a.source) &&
  a.u === b.u &&
  a.v === b.v;
export function realWall(r: Ring, a: Pair, b: Pair) {
  const index = (p: Pair) =>
    r.pairs.findIndex((q) => q.id === p.id && same(p.top, q.top) && same(p.bottom, q.bottom));
  const i = index(a),
    j = index(b),
    n = r.pairs.length;
  if (i < 0 || j < 0 || i === j) return false;
  const k = (i + 1) % n === j ? i : (j + 1) % n === i ? j : -1;
  return k >= 0 && hasEdge(r, k) && !isVirtual(r, k);
}

function snapshots(ring: Ring, previews: Preview[]) {
  return [ring, ...previews.filter((p) => active(p) && p.input.id === ring.id).map((p) => p.input)];
}

export function sourceReview(inputs: Input[], rows: Row[]) {
  const history = historiesByRecord(rows);
  return inputs.map(({ recordId, ring, shown, accepted }, i) => {
    const previews = history.get(recordId) ?? [];
    const pairs = ring.pairs.map((p) => manualPair(p, previews));
    const snapshot = snapshots(ring, previews).find(
      (r) =>
        r.closed &&
        !r.closure &&
        r.pairs.length === pairs.length &&
        r.pairs.every((p, j) => {
          const q = pairs[j];
          return (
            q && !p.gapAfter && p.id === q.id && same(p.top, q.top) && same(p.bottom, q.bottom)
          );
        }),
    );
    return {
      seat: i + 1,
      shown,
      accepted,
      undone: previews.some((p) => p.actions.includes("undone")),
      retained: ring.pairs.filter(assisted).length,
      unresolved: pairs.flatMap((p, j) => (p ? [] : [j + 1])),
      snapshot: !snapshot ? null : snapshot === ring ? "final" : "input",
    };
  });
}

export function arcTeam(
  rows: Row[],
  task: string,
  mode: Mode,
  adopt?: ReadonlySet<string>,
  traceAll = false,
) {
  if (mode === "actual" && (adopt || methodsByTask(rows).get(task) !== "tools"))
    throw Error("Use actual tools groups only");
  const state = prepareTeam(rows, task, mode, {}, adopt);
  const { c, hand, original } = state;
  const snap = snapshotFor(state);
  const { corners } = evidence(c, rows, hand);
  const history = historiesByRecord(rows);
  const versions = new Map(
    c.inputs.map((x) => {
      const raw = hand?.get(x.recordId);
      const v = raw ? [raw] : snapshots(x.ring, history.get(x.recordId) ?? []);
      return [x.participantId, v] as const;
    }),
  );
  const ledger = snap.ledger.map((g, i) => {
    const manualDirect = g.direct.filter((id) => {
      const a = corners[i].find((t) => t.person === id)?.manual;
      const b = corners[(i + 1) % corners.length].find((t) => t.person === id)?.manual;
      return a && b && versions.get(id)?.some((r) => realWall(r, a, b));
    });
    const byPerson = new Map(corners[i].map((t) => [t.person, t.manual]));
    const sources = g.sources.map((p) => {
      const q = byPerson.get(p.person);
      return { ...p, manualSpan: q ? Math.abs(delta(q.top.u, q.bottom.u)) : null };
    });
    return { ...g, sources, manualDirect, manualTurn: [] as string[] };
  });
  // A signed angle is meaningful only if the two physical walls and three
  // manual corners coexisted. A coherent departure from 90 degrees is a review
  // signal, including when the submitted points are already orthogonal.
  const turns = ledger.map((g, i) => {
    const prev = (i + ledger.length - 1) % ledger.length,
      next = (i + 1) % ledger.length;
    return g.manualDirect.flatMap((id) => {
      if (!ledger[prev].manualDirect.includes(id)) return [];
      const [a, b, d] = [prev, i, next].map((k) => corners[k].find((t) => t.person === id)?.manual);
      if (!a || !b || !d || !versions.get(id)?.some((r) => realWall(r, a, b) && realWall(r, b, d)))
        return [];
      const [x, y, z] = [project(a), project(b), project(d)];
      if (!x || !y || !z) return [];
      const u = x.x - y.x,
        v = x.z - y.z,
        w = z.x - y.x,
        t = z.z - y.z;
      if (Math.min(Math.hypot(u, v), Math.hypot(w, t)) < 1e-9) return [];
      g.manualTurn.push(id);
      return [(Math.atan2(-(u * w + v * t), Math.abs(u * t - v * w)) * 180) / Math.PI];
    });
  });
  const { inputs, trace } = matchingInputs(c, rows, hand);
  const canCheck = trace.recovered > 0 && !c.space && !c.inputs.some((r) => r.ring.closure);
  // This second vote can mark disagreement. It can never replace c or produce an extra candidate.
  const alt = canCheck ? reassign(c, inputs) : c;
  const fv = correspondence(c, alt);
  const hf = hand ? correspondence(original, c) : null;
  if (hand && (trace.mixed || hf?.changed !== snap.changedGroups))
    throw Error("Evidence drift in simulation");
  return {
    ...snap,
    ledger,
    turns,
    trace,
    fv,
    hf,
    ballot: traceAll ? ballotTrace(state) : undefined,
    activity: mode === "actual" ? toolActivity(c, rows) : undefined,
    sources: mode === "actual" ? sourceReview(c.inputs, rows) : [],
    handClosed: !!alt.ring,
    handSelected: alt.groups.filter((g) => g.selected).length,
    handStatus: alt.ring ? "ok" : alt.issues[0]?.code,
  };
}
