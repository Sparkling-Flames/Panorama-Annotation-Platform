import type { Comparison, Member } from "./types.ts";
import type { Ring } from "../model.ts";
import { isVirtual } from "../geometry/index.ts";

// Only a single omitted turn bracketed by the same physical wall endpoints.
export function restorations(c: Comparison) {
  const options: { id: string; member: Member; after: number; label: string; ring: Ring }[] = [];
  const base = c.ring;
  if (!base) return options;
  const known = new Map<string, Map<number, string>>();
  for (const g of c.groups) {
    if (g.ambiguous || !g.selected) continue;
    for (const m of g.members) {
      const indices = known.get(m.recordId) ?? new Map<number, string>();
      indices.set(m.index, g.id);
      known.set(m.recordId, indices);
    }
  }
  const inputs = new Map(c.inputs.map((p) => [p.recordId, p.ring]));
  c.groups.forEach((g, index) => {
    if (g.selected || g.ambiguous) return;
    for (const member of g.members) {
      const { recordId, index: i, pair } = member;
      const ring = inputs.get(recordId)!;
      const n = ring.pairs.length;
      const prev = (i + n - 1) % n;
      if (isVirtual(ring, prev) || isVirtual(ring, i)) continue;
      const left = known.get(recordId)?.get(prev),
        right = known.get(recordId)?.get((i + 1) % n);
      if (!left || !right) continue;
      const after = base.pairs.findIndex(({ id }, k) => {
        const next = base.pairs[(k + 1) % base.pairs.length].id;
        return (id === left && next === right) || (id === right && next === left);
      });
      if (after < 0 || isVirtual(base, after)) continue;
      const pairs = base.pairs.slice();
      pairs.splice(after + 1, 0, {
        id: g.id,
        top: { ...pair.top, id: g.id + "-top" },
        bottom: { ...pair.bottom, id: g.id + "-bottom" },
      });
      options.push({
        id: g.id,
        member,
        after,
        label: "C" + (index + 1) + " · " + member.participantId,
        ring: { ...base, pairs },
      });
    }
  });
  return options;
}
