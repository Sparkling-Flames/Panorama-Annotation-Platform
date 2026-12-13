import { compare, type Comparison, type Filter } from "../../src/consensus/index.ts";
import { methodsByTask } from "../../src/project/method.ts";
import { fit, delta, wrap, project } from "../../src/geometry/index.ts";
import type { Pair, Ring } from "../../src/model.ts";
import type { Row } from "../../src/contracts.ts";
import { assisted, evidence } from "./evidence.ts";
import {
  agreementCaps,
  assess,
  describe,
  positions,
  wallMedian,
  type Candidate,
} from "./geometry.ts";

export type Mode = "actual" | "range" | "straighten";
const rays = (p: Pair) => [wrap(p.top.u + delta(p.top.u, p.bottom.u) / 2), p.top.v, p.bottom.v];
const layout = (r: Ring) => ({ xy: positions(r), heights: r.pairs.map((p) => project(p)!.h) });

function identities(c: Comparison) {
  return c.groups
    .filter((g) => g.selected)
    .map((g) =>
      JSON.stringify(g.members.map((m) => JSON.stringify([m.recordId, m.pair.id])).sort()),
    )
    .sort();
}

export function prepareTeam(
  rows: Row[],
  task: string,
  mode: Mode,
  filter: Filter = {},
  adopt?: ReadonlySet<string>,
) {
  const original = compare(rows, task, filter);
  const first = original.inputs;
  const hand = mode === "actual" ? undefined : new Map(first.map((r) => [r.recordId, r.ring]));
  let c = original;
  const actions: Record<string, string> = {};
  if (hand && mode !== "actual") {
    if (
      methodsByTask(rows).get(task) !== "manual" ||
      original.policy.assist ||
      original.space ||
      hand.size !== first.length
    )
      throw Error("Simulation requires a single ordinary hand-drawn team.");
    // The source records and task policy stay untouched. Only a private in-memory
    // copy of each eligible first ring is projected for this simulation.
    const trial = structuredClone(rows);
    for (const { receipts, manifest } of trial) {
      for (const { recordId, revision } of receipts) {
        if (!hand.has(recordId)) continue;
        if (revision.previews.length || revision.ring.pairs.some(assisted))
          throw Error("Not a hand-drawn source");
        const result = fit(revision.ring, { method: mode });
        const use = !adopt || adopt.has(manifest.participantId);
        actions[recordId] = result.ok ? (use ? "applied" : "not-applied") : result.issues[0].code;
        if (result.ok && use) revision.ring = result.ring;
      }
    }
    c = compare(trial, task, filter);
    if (c.N !== original.N || c.inputs.some((r, i) => r.recordId !== first[i].recordId))
      throw Error("Simulation changed the eligible team");
  }
  return { original, c, rows, mode, hand, actions };
}

export function snapshotFor(state: ReturnType<typeof prepareTeam>, c = state.c) {
  const { original, rows, mode, hand, actions } = state;
  const first = original.inputs;
  const { corners, retained, reason: gate } = evidence(c, rows, hand);
  const ring = c.ring;
  const frame = ring ? describe(ring) : null;
  const reason = gate ?? frame?.reason ?? null;
  const methods: Record<string, Candidate> = {};
  methods.M0 = frame
    ? { status: "ok", xy: frame.xy, heights: frame.heights, shift: 0, ground: 0, fraction: 0 }
    : { status: c.issues[0]?.code ?? "no-ring" };
  const ledger = c.order.map((id, i) => ({
    id,
    direct: c.walls[i].direct,
    sources: corners[i].map(({ person, final, manual }) => ({
      person,
      pair: final.id,
      f: rays(final),
      m: manual ? rays(manual) : null,
      retained: assisted(final),
    })),
  }));
  const snapshot = {
    mode,
    n: c.N,
    retained,
    reason,
    methods,
    ring,
    frame,
    ledger,
    caps:
      !reason && ring && frame
        ? agreementCaps(
            ring,
            frame.limits,
            ledger.map((c) => c.sources.map((v) => v.m)),
          )
        : null,
    // Evaluation-only checks on the pre-simulation inputs. Never sent to a solver worker.
    before: hand && original.ring ? layout(original.ring) : undefined,
    calibration:
      mode === "straighten"
        ? first.map((r) => ({ record: r.recordId, ...layout(r.ring) }))
        : undefined,
    originalStatus: original.ring ? "ok" : original.issues[0]?.code,
    originalCount: original.groups.filter((g) => g.selected).length,
    selectedCount: c.groups.filter((g) => g.selected).length,
    shown: mode === "actual" ? first.filter((r) => r.shown).length : null,
    accepted: mode === "actual" ? first.filter((r) => r.accepted).length : null,
    changedGroups: JSON.stringify(identities(c)) !== JSON.stringify(identities(original)),
    applied:
      mode === "actual" ? null : Object.values(actions).filter((v) => v === "applied").length,
    members: c.inputs.map((r) => ({
      person: r.participantId,
      record: r.recordId,
      revision: r.revisionId,
      action: actions[r.recordId] ?? (r.accepted ? "accepted" : r.shown ? "shown" : "unseen"),
    })),
    support: corners.map((group) => group.length),
    direct: c.walls.map((w) => w.direct.length),
  };
  if (reason || !ring) {
    for (const method of ["M1", "M1+", "M1+strict", "M2"])
      methods[method] = { status: reason ?? "no-ring" };
    return snapshot;
  }
  for (const [key, method] of [
    ["M1", "range"],
    ["M1+", "straighten"],
  ] as const) {
    const fitted = fit(ring, { method });
    const result = fitted.ok
      ? assess(ring, positions(fitted.ring), method === "straighten")
      : { status: fitted.issues[0].code };
    methods[key] = result;
    if (method === "straighten")
      methods["M1+strict"] = fitted.ok ? assess(ring, positions(fitted.ring)) : result;
  }
  const wall = wallMedian(c.walls, corners);
  methods.M2 = wall ? assess(ring, wall) : { status: "axis" };
  return snapshot;
}

export function runTeam(rows: Row[], task: string, mode: Mode, filter: Filter = {}) {
  return snapshotFor(prepareTeam(rows, task, mode, filter));
}
