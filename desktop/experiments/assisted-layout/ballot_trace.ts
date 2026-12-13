/** Reconstruct every eligible first submission, including marks outside the final ring.
 * Kept in the read-only calculation process. Exports replace record IDs by local seats. */
import type { prepareTeam } from "./experiment.ts";
import { locateManual, assisted } from "./evidence.ts";
import type { Pair } from "../../src/model.ts";
import type { Member } from "../../src/consensus/index.ts";

function point(p: Pair) {
  const { id, top, bottom } = p;
  const simple = ({ u, v, id, source }: Pair["top"]) => ({ u, v, id, source });
  return { id, top: simple(top), bottom: simple(bottom) };
}
export function ballotTrace({ c, rows, hand }: ReturnType<typeof prepareTeam>) {
  const resolve = locateManual(rows, hand);
  const index = new Map<string, Map<number, { group: number; m: Member }>>();
  const people = new Set(c.inputs.map((r) => r.participantId));
  if (c.inputs.length !== c.N || people.size !== c.N) throw Error("Nonunique seat");
  const groups = c.groups.map((g, i) => {
    const ids = new Set(g.members.map((m) => m.participantId));
    if (
      ids.size !== g.members.length ||
      g.selected !== ids.size >= c.N * c.algorithm.supportFraction
    )
      throw Error("Inconsistent group vote");
    const pos = c.order.indexOf(g.id);
    for (const m of g.members) {
      const bag = index.get(m.recordId) ?? new Map();
      if (bag.has(m.index)) throw Error("Repeated source vote");
      bag.set(m.index, { group: i + 1, m });
      index.set(m.recordId, bag);
    }
    return {
      group: i + 1,
      id: g.id,
      order: pos < 0 ? null : pos + 1,
      support: ids.size,
      selected: g.selected,
      ambiguous: g.ambiguous,
    };
  });
  const voted = c.N >= c.algorithm.minimumPeople;
  const seats = c.inputs.map((s, i) => {
    const bag = index.get(s.recordId);
    if (voted && (!bag || bag.size !== s.ring.pairs.length))
      throw Error("Incomplete source coverage");
    const marks = s.ring.pairs.map((p, k) => {
      const item = bag?.get(k);
      if (
        voted &&
        (!item ||
          item.m.participantId !== s.participantId ||
          item.m.revisionId !== s.revisionId ||
          item.m.pair !== p)
      )
        throw Error("Source identity mismatch");
      const info = item ? groups[item.group - 1] : null,
        manual = resolve(s.recordId, p);
      if (hand) {
        const old = hand.get(s.recordId)?.pairs[k];
        if (!old || !manual || JSON.stringify(point(old)) !== JSON.stringify(point(manual)))
          throw Error("Simulation lost the source version");
      }
      return {
        index: k + 1,
        group: item?.group ?? null,
        order: info?.order ?? null,
        selected: info?.selected ?? null,
        retained: assisted(p),
        manual: manual ? point(manual) : null,
        final: point(p),
      };
    });
    const walls = c.walls.map((w) => {
      const stance = w.people.find((p) => p.participantId === s.participantId);
      if (!stance) throw Error("Missing wall attribution");
      return stance.kind;
    });
    return {
      seat: i + 1,
      person: s.participantId,
      record: s.recordId,
      revision: s.revisionId,
      marks,
      walls,
    };
  });
  if (index.size !== (voted ? c.N : 0)) throw Error("Unexpected source roster");
  return { seats, groups };
}
