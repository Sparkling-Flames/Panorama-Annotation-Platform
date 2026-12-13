import type { Comparison } from "../../src/consensus/index.ts";
import type { Row } from "../../src/contracts.ts";
import type { Endpoint, Pair, Preview, Ring } from "../../src/model.ts";

export const assisted = (p: Pair) => p.top.source === "assist" || p.bottom.source === "assist";
const identical = (a: Endpoint, b: Endpoint) =>
  a.id === b.id && a.u === b.u && a.v === b.v && a.source === b.source;
export const active = (p: Preview) => ["accepted", "redone"].includes(p.actions.at(-1)!);

export function historiesByRecord(rows: Row[]) {
  return new Map(
    rows.flatMap((row) => row.receipts.map((r) => [r.recordId, r.revision.previews] as const)),
  );
}

// Counts refer to the final submission compared to the last still-active
// preview. They are never used to award, remove or down-weight a vote.
export function toolActivity(c: Pick<Comparison, "inputs">, rows: Row[]) {
  const histories = historiesByRecord(rows);
  const x = {
    unseen: 0,
    notAccepted: 0,
    dismissed: 0,
    undone: 0,
    active: 0,
    redone: 0,
    editedPeople: 0,
    editedPairs: 0,
    insertedPairs: 0,
    removedPairs: 0,
  };
  for (const { ring, recordId, shown, accepted } of c.inputs) {
    const h = histories.get(recordId) ?? [];
    if (!shown) {
      x.unseen++;
      continue;
    }
    if (!accepted) {
      x.notAccepted++;
      if (h.some((p) => p.actions.includes("dismissed"))) x.dismissed++;
      continue;
    }
    const preview = h.findLast(active);
    if (!preview) {
      x.undone++;
      continue;
    }
    x.active++;
    if (preview.actions.at(-1) === "redone") x.redone++;
    const out = preview.output.pairs;
    const before = x.editedPairs;
    for (const p of ring.pairs) {
      const prior = out.find((q) => q.id === p.id);
      if (!prior) {
        x.insertedPairs++;
        continue;
      }
      if (
        (p.top.source === "manual" && !identical(prior.top, p.top)) ||
        (p.bottom.source === "manual" && !identical(prior.bottom, p.bottom))
      )
        x.editedPairs++;
    }
    if (x.editedPairs !== before) x.editedPeople++;
    x.removedPairs += out.filter((q) => !ring.pairs.some((p) => p.id === q.id)).length;
  }
  return x;
}

// Walk whole, active preview snapshots in reverse. A pointwise combination of
// manual ?? original can describe a pair the person never actually drew.
export function manualPair(final: Pair, previews: Preview[]): Pair | null {
  let pair = final;
  for (let i = previews.length - 1; i >= 0; i--) {
    const p = previews[i];
    if (!active(p)) continue;
    const out = p.output.pairs.find((q) => q.id === pair.id);
    const prior = p.input.pairs.find((q) => q.id === pair.id);
    if (!assisted(pair)) {
      // X linking can mark both endpoints manual while leaving a fitted Y intact.
      if (!out || !prior) continue;
      for (const end of ["top", "bottom"] as const) {
        const q = pair[end],
          fitted = out[end];
        if (
          q.source === "manual" &&
          q.id === fitted.id &&
          fitted.source === "assist" &&
          fitted.v !== prior[end].v &&
          q.v === fitted.v
        )
          return null;
      }
      continue;
    }
    if (!out || !identical(out.top, pair.top) || !identical(out.bottom, pair.bottom)) return null;
    if (!prior || prior.top.id !== pair.top.id || prior.bottom.id !== pair.bottom.id) return null;
    pair = prior;
  }
  return assisted(pair) ? null : pair;
}

export type Observation = {
  person: string;
  final: Pair;
  manual: Pair | null;
};

export function locateManual(rows: Row[], simulatedFrom?: ReadonlyMap<string, Ring>) {
  const histories = historiesByRecord(rows);
  return (recordId: string, final: Pair) => {
    if (!simulatedFrom) return manualPair(final, histories.get(recordId) ?? []);
    if (!assisted(final)) return final;
    return (
      simulatedFrom
        .get(recordId)
        ?.pairs.find(
          (p) => p.id === final.id && p.top.id === final.top.id && p.bottom.id === final.bottom.id,
        ) ?? null
    );
  };
}

export function evidence(c: Comparison, rows: Row[], simulatedFrom?: ReadonlyMap<string, Ring>) {
  const resolve = locateManual(rows, simulatedFrom);
  const users = new Set(
    c.groups
      .filter((g) => g.selected)
      .flatMap((g) => g.members.filter((m) => assisted(m.pair)).map((m) => m.participantId)),
  );
  const corners = c.order.map((id) =>
    c.groups
      .find((g) => g.id === id)!
      .members.map((m) => {
        const final = m.pair;
        const manual = resolve(m.recordId, final);
        return { person: m.participantId, final, manual };
      }),
  );
  const reason =
    !c.policy.assist && !simulatedFrom
      ? "manual"
      : !c.ring
        ? (c.issues[0]?.code ?? "no-ring")
        : c.space || c.ring.closure
          ? "space"
          : !users.size
            ? "no-retained"
            : c.groups.some((g) => g.selected && g.ambiguous)
              ? "ambiguous"
              : c.walls.some((w) => w.virtual.length || !w.direct.length)
                ? "no-direct"
                : corners.some((group) => group.some((m) => m.final.locked))
                  ? "locked"
                  : null;
  return { corners, retained: users.size, reason };
}
