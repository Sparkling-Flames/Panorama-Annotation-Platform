import type { Comparison, Input } from "../consensus/types.ts";
import { isVirtual } from "../geometry/index.ts";

type Structure = { people: Input[]; uncertain: boolean };

// A closed ring is identified by its undirected edges, including minority corners.
export function structures(c: Comparison): Structure[] {
  const corner = new Map<string, Map<string, string>>();
  const uncertain = new Set<string>();
  for (const group of c.groups) {
    for (const { recordId, pair, ambiguous } of group.members) {
      const ids = corner.get(recordId) ?? new Map<string, string>();
      ids.set(pair.id, group.id);
      corner.set(recordId, ids);
      if (ambiguous || group.ambiguous) uncertain.add(recordId);
    }
  }
  const groups = new Map<string, Structure>();
  for (const input of c.inputs) {
    const { ring, recordId } = input;
    const ids = ring.pairs.map((p) => corner.get(recordId)?.get(p.id));
    const unresolved =
      uncertain.has(recordId) || ids.includes(undefined) || new Set(ids).size !== ids.length;
    const edges = ids.map(
      (id, i) => [id, ids[(i + 1) % ids.length]].sort().join("-") + (isVirtual(ring, i) ? "*" : ""),
    );
    const key = unresolved ? "?" + recordId : edges.sort().join(",");
    const group = groups.get(key) ?? { people: [], uncertain: unresolved };
    group.people.push(input);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.people.length - a.people.length);
}
