/** Alternative observation coordinates for the existing correspondence algorithm.
 * A private experiment only. The submitted ID set and sequence own all topology.
 */
import {
  adjust,
  type Comparison,
  type Filter,
  type Input,
  type Member,
} from "../../src/consensus/index.ts";
import { clusters } from "../../src/consensus/matching.ts";
import { methodsByTask } from "../../src/project/method.ts";
import { delta, wrap } from "../../src/geometry/index.ts";
import type { Row } from "../../src/contracts.ts";
import type { Ring } from "../../src/model.ts";
import { locateManual, assisted, toolActivity } from "./evidence.ts";
import { prepareTeam, snapshotFor, type Mode } from "./experiment.ts";

const identity = (m: Member) =>
  JSON.stringify([m.recordId, m.revisionId, m.pair.id, m.pair.top.id, m.pair.bottom.id]);

export function matchingInputs(c: Comparison, rows: Row[], hand?: ReadonlyMap<string, Ring>) {
  const resolve = locateManual(rows, hand);
  const inputs = structuredClone(c.inputs);
  const trace = { total: 0, current: 0, recovered: 0, mixed: 0, activePeople: 0 };
  for (const input of inputs) {
    if (input.ring.pairs.some(assisted)) trace.activePeople++;
    input.ring.pairs = input.ring.pairs.map((p) => {
      trace.total++;
      if (!assisted(p)) {
        trace.current++;
        return p;
      }
      const q = resolve(input.recordId, p);
      if (!q) {
        trace.mixed++;
        return p;
      }
      trace.recovered++;
      // Keep even a changed order, lock, opening, and every newly drawn endpoint.
      return { ...p, top: { ...q.top }, bottom: { ...q.bottom } };
    });
  }
  return { inputs, trace };
}

export function reassign(final: Comparison, inputs: Input[]): Comparison {
  if (inputs.length !== final.N) throw Error("Team identity changed");
  const finalByRecord = new Map(final.inputs.map((i) => [i.recordId, i]));
  for (const [i, row] of inputs.entries()) {
    const f = final.inputs[i];
    if (
      row.recordId !== f.recordId ||
      row.participantId !== f.participantId ||
      row.revisionId !== f.revisionId ||
      row.ring.id !== f.ring.id ||
      row.ring.pairs.length !== f.ring.pairs.length ||
      row.ring.pairs.some((p, j) => {
        const q = f.ring.pairs[j];
        return p.id !== q.id || p.top.id !== q.top.id || p.bottom.id !== q.bottom.id;
      })
    )
      throw Error("Final point identity or order changed");
  }
  if (final.N < final.algorithm.minimumPeople) return final;
  const groups = clusters(inputs).map((members, i) => ({
    id: "c" + (i + 1),
    selected: false,
    ambiguous: false,
    anchorRecordId: members[0].recordId,
    anchorTie: false,
    members: members.map((m) => {
      // Only membership comes from the alternate rays. Use F for all medians, caps and heights.
      const pair = finalByRecord.get(m.recordId)!.ring.pairs[m.index];
      return { ...m, pair, u: wrap(pair.top.u + delta(pair.top.u, pair.bottom.u) / 2) };
    }),
  }));
  // Empty edit list re-aggregates the supplied partition via the desktop's own
  // voter, order checks, wall ledger and ring validation. No user edit is saved.
  return adjust({ ...final, groups }, []);
}

function ordered(c: Comparison) {
  return c.order.length
    ? c.order.map((id) => c.groups.find((g) => g.id === id)!)
    : c.groups.filter((g) => g.selected);
}

export function correspondence(left: Comparison, right: Comparison) {
  // Cross-path mapping for measurement only. A strict majority of BOTH groups
  // has to be the same submitted observations. Never align using reference geometry.
  const sources = ordered(left),
    targets = ordered(right);
  const lookup = new Map(
    right.groups.flatMap((g) => g.members.map((m) => [identity(m), g] as const)),
  );
  const pairs = sources.map(() => -1);
  const exact = sources.map(() => false);
  const events = [];
  for (const a of left.groups) {
    const overlap = new Map<string, number>();
    for (const m of a.members) {
      const b = lookup.get(identity(m));
      if (!b) throw Error("Cross-path member identity mismatch");
      overlap.set(b.id, (overlap.get(b.id) ?? 0) + 1);
    }
    for (const [id, shared] of overlap) {
      const b = right.groups.find((g) => g.id === id)!;
      if (!a.selected && !b.selected) continue;
      const leftCount = a.members.length,
        rightCount = b.members.length;
      const same = shared === leftCount && shared === rightCount;
      const match = a.selected && b.selected && 2 * shared > Math.max(leftCount, rightCount);
      if (match) {
        pairs[sources.indexOf(a)] = targets.indexOf(b);
        exact[sources.indexOf(a)] = same;
      }
      if (!same)
        events.push({
          left: a.id,
          right: id,
          leftCount,
          rightCount,
          shared,
          leftIn: a.selected,
          rightIn: b.selected,
          match,
        });
    }
  }
  const mapped = pairs.filter((i) => i !== -1);
  if (new Set(mapped).size !== mapped.length) throw Error("Duplicate diagnostic link");
  return { changed: events.length > 0, events, pairs, exact };
}

function support(c: Comparison) {
  return ordered(c).map((g) => ({ id: g.id, n: g.members.length }));
}

// Two exhaustive sensitivity checks per eligible group. Vary only whether one
// proposal is retained. The participant, first revision and all point IDs stay.
export function singleSwitches(hand: Comparison, final: Comparison) {
  const movers =
    final.N < final.algorithm.minimumPeople
      ? []
      : final.inputs.flatMap((p, i) => (p.ring.pairs.some(assisted) ? [i] : []));
  function switched(base: Comparison, opposite: Comparison) {
    const out = {
      changed: 0,
      count: 0,
      lost: 0,
      gained: 0,
      disagree: 0,
      finalInvalid: 0,
      matchedInvalid: 0,
      matchedOnly: 0,
      finalOnly: 0,
    };
    for (const i of movers) {
      const inputs = base.inputs.with(i, opposite.inputs[i]);
      const team = { ...base, inputs };
      const f = reassign(team, inputs);
      const v = reassign(team, hand.inputs);
      if (correspondence(base, f).changed) out.changed++;
      if (ordered(base).length !== ordered(f).length) out.count++;
      if (base.ring && !f.ring) out.lost++;
      if (!base.ring && f.ring) out.gained++;
      if (correspondence(f, v).changed) out.disagree++;
      if (!f.ring) out.finalInvalid++;
      if (!v.ring) out.matchedInvalid++;
      if (!f.ring && v.ring) out.matchedOnly++;
      if (f.ring && !v.ring) out.finalOnly++;
    }
    return out;
  }
  return { trials: movers.length, only: switched(hand, final), except: switched(final, hand) };
}

export function runVotes(rows: Row[], task: string, mode: Mode, filter: Filter = {}) {
  if (mode === "actual" && methodsByTask(rows).get(task) !== "tools")
    throw Error("Use actual tools tasks only");
  const state = prepareTeam(rows, task, mode, filter);
  const { c, original, hand } = state;
  const standard = snapshotFor(state);
  const { inputs, trace } = matchingInputs(c, rows, hand);
  const canCompare = trace.recovered > 0 && !c.space && !c.inputs.some((r) => r.ring.closure);
  const alternative = canCompare ? reassign(c, inputs) : c;
  const variant = snapshotFor(state, alternative);
  // Calibration and unassisted consensus are evaluated once per team.
  delete (variant as Partial<typeof variant>).calibration;
  delete (variant as Partial<typeof variant>).before;
  const hf = hand ? correspondence(original, c) : null;
  const hv = hand ? correspondence(original, alternative) : null;
  const fv = correspondence(c, alternative);
  if (hf && hf.changed !== standard.changedGroups) throw Error("Support ledger mismatch");
  if (hand && trace.mixed) throw Error("Simulation lost its paired source");
  const switches = mode === "straighten" ? singleSwitches(original, c) : undefined;
  const activity = mode === "actual" ? toolActivity(c, rows) : undefined;
  return {
    ...standard,
    votes: {
      trace,
      variant,
      hf,
      hv,
      fv,
      switches,
      activity,
      hand: hand ? support(original) : null,
      final: support(c),
      matched: support(alternative),
      handDirect: hand ? original.walls.map((w) => w.direct.length) : null,
    },
  };
}
