import type { Closure, Endpoint, Pair, Ring, UV } from "../model.ts";
import { hasEdge, isVirtual, wrap } from "../geometry/index.ts";

export type End = "top" | "bottom";
export type Selection = { id: string; part: End | "wall" };
export type Edge = { ring: string; first: string; second: string };

const endpoint = ({ u, v }: UV): Endpoint => ({
  id: crypto.randomUUID(),
  u,
  v,
  original: { u, v },
  source: "click",
});
// A stroke specifies only the foot's height. Two clicks specify both coordinates.
type Foot = number | UV;
const pair = (top: UV, bottom: Foot, gapAfter: boolean): Pair => ({
  id: crypto.randomUUID(),
  top: endpoint(top),
  ...(typeof bottom === "number"
    ? { bottom: endpoint({ u: top.u, v: bottom }), stroke: true }
    : { bottom: endpoint(bottom) }),
  gapAfter,
});

export function edgeRef({ id, pairs }: Ring, first: string): Edge | undefined {
  const i = pairs.findIndex((p) => p.id === first);
  if (i < 0 || pairs.length < 2 || (pairs.length === 2 && i === 1)) return;
  return { ring: id, first, second: pairs[(i + 1) % pairs.length].id };
}

export function isCurrent(ring: Ring, edge: Edge): boolean {
  return edge.ring === ring.id && edgeRef(ring, edge.first)?.second === edge.second;
}

// An open ring may omit gapAfter on its last pair. Make that break explicit
// before a change that could move it or introduce another gap.
function explicitPairs({ closed, pairs }: Ring) {
  if (closed || !pairs.length || pairs.some((p) => p.gapAfter)) return pairs;
  return [...pairs.slice(0, -1), { ...pairs.at(-1)!, gapAfter: true }];
}

export function setClosure(
  r: Ring,
  edge: Edge,
  groupId: string,
  evidence: Closure["evidence"],
): Ring {
  if (!isCurrent(r, edge)) return r;
  const { first: from, second: to } = edge;
  const previous = r.closure;
  if (previous?.from === from && previous.groupId === groupId && previous.evidence === evidence)
    return r;
  // Changing the boundary never asserts that the old opening is a real wall.
  const pairs = r.pairs.map((p, i) => {
    if (p.id === from) return { ...p, gapAfter: false };
    if (p.id === previous?.from || !hasEdge(r, i)) return { ...p, gapAfter: true };
    return p;
  });
  const closed = pairs.length >= 3 && !pairs.some((p) => p.gapAfter);
  return { ...r, pairs, closed, closure: { groupId, from, to, evidence } };
}

// Keep known walls when a boundary changes. New neighbors stay disconnected.
function reconcileClosure(before: Ring, next: Ring): Ring {
  const { closure, pairs } = next;
  if (!closure || pairs.some((_, i) => isVirtual(next, i))) return next;
  if (
    pairs.length === 2 &&
    hasEdge(next, 0) &&
    pairs[1].id === closure.from &&
    pairs[0].id === closure.to
  ) {
    return { ...next, closure: { ...closure, from: pairs[0].id, to: pairs[1].id } };
  }
  const walls = new Map<string, string>();
  before.pairs.forEach((p, i) => {
    if (hasEdge(before, i) && !isVirtual(before, i))
      walls.set(p.id, before.pairs[(i + 1) % before.pairs.length].id);
  });
  // Reordering can reverse the same opening. In a triangle every edge reverses,
  // so the breaks must follow their endpoints instead of their old positions.
  if (pairs.length === before.pairs.length && edgeRef(next, closure.to)?.second === closure.from) {
    const kept = pairs.map((p, i) => {
      const other = pairs[(i + 1) % pairs.length].id;
      const gapAfter =
        p.id !== closure.to && walls.get(p.id) !== other && walls.get(other) !== p.id;
      return { ...p, gapAfter };
    });
    return {
      ...next,
      pairs: kept,
      closed: next.closed && !kept.some((p) => p.gapAfter),
      closure: { ...closure, from: closure.to, to: closure.from },
    };
  }
  return {
    id: next.id,
    closed: false,
    pairs: pairs.map((p, i) => {
      const other = pairs[(i + 1) % pairs.length].id;
      if (p.gapAfter || walls.get(p.id) === other || walls.get(other) === p.id) return p;
      return { ...p, gapAfter: true };
    }),
  };
}

export function addPair(r: Ring, top: UV, bottom: Foot, breakBefore = false): Ring {
  if (r.closed) return r;
  const pairs = r.pairs.slice();
  const last = pairs.at(-1);
  if (last) {
    // An explicit last-to-first wall and an internal gap need a specific insertion edge.
    if (pairs.length >= 3 && !last.gapAfter && pairs.some((p) => p.gapAfter)) return r;
    pairs[pairs.length - 1] = { ...last, gapAfter: breakBefore };
  }
  pairs.push(pair(top, bottom, true));
  return { ...r, pairs };
}

export function insertPair(r: Ring, edge: Edge, top: UV, bottom: Foot): Ring {
  if (!isCurrent(r, edge)) return r;
  const pairs = explicitPairs(r).slice();
  const i = pairs.findIndex((p) => p.id === edge.first);
  pairs.splice(i + 1, 0, pair(top, bottom, !!pairs[i].gapAfter));
  return reconcileClosure(r, { ...r, pairs });
}

export function deletePair(r: Ring, id: string): Ring {
  const n = r.pairs.length;
  const i = r.pairs.findIndex((p) => p.id === id);
  if (i < 0) return r;
  const pairs = r.pairs.filter((p) => p.id !== id);
  if (pairs.length) {
    const prev = (i - 1 + pairs.length) % pairs.length;
    const gap = !!pairs[prev].gapAfter || !!r.pairs[i].gapAfter;
    pairs[prev] = { ...pairs[prev], gapAfter: gap };
    // Two corners have only one possible wall. Preserve either the surviving
    // wall or the joined path through the removed corner, regardless of start.
    if (n === 3 && !pairs[1].gapAfter) pairs[0] = { ...pairs[0], gapAfter: false };
    if (n <= 3) pairs[pairs.length - 1] = { ...pairs[pairs.length - 1], gapAfter: true };
  }
  return reconcileClosure(r, { ...r, closed: r.closed && pairs.length >= 3, pairs });
}

export function movePair(r: Ring, id: string, direction: -1 | 1): Ring {
  const i = r.pairs.findIndex((p) => p.id === id);
  const j = i + direction;
  if (i < 0 || !r.pairs[j]) return r;
  const pairs = r.pairs.slice();
  // Reorder the points, keeping the breaks between the same drawing positions.
  pairs[i] = { ...r.pairs[j], gapAfter: !!r.pairs[i].gapAfter };
  pairs[j] = { ...r.pairs[i], gapAfter: !!r.pairs[j].gapAfter };
  const boundary = Math.min(i, j);
  if (r.pairs[boundary].gapAfter) {
    // Swapping the ends of two disconnected segments does not confirm new walls.
    const left = (boundary + pairs.length - 1) % pairs.length;
    pairs[left] = { ...pairs[left], gapAfter: true };
    pairs[boundary + 1] = { ...pairs[boundary + 1], gapAfter: true };
  }
  return reconcileClosure(r, { ...r, pairs });
}

export function setStart(r: Ring, id: string): Ring {
  const i = r.pairs.findIndex((p) => p.id === id);
  if (i < 1 || r.pairs.length < 3) return r;
  const pairs = explicitPairs(r);
  return { ...r, pairs: [...pairs.slice(i), ...pairs.slice(0, i)] };
}

export function toggleGap(r: Ring, id: string): Ring {
  if (!edgeRef(r, id)) return r;
  const pairs = explicitPairs(r).map((p) => (p.id === id ? { ...p, gapAfter: !p.gapAfter } : p));
  return reconcileClosure(r, {
    ...r,
    closed: pairs.length >= 3 && !pairs.some((p) => p.gapAfter),
    pairs,
  });
}

export function closeRing(r: Ring): Ring {
  if (r.closed || r.pairs.length < 3) return r;
  const last = r.pairs.at(-1)!;
  if (!last.gapAfter && r.pairs.some((p) => p.gapAfter)) return r;
  const pairs = [...r.pairs.slice(0, -1), { ...last, gapAfter: false }];
  return { ...r, closed: !pairs.some((p) => p.gapAfter), pairs };
}

export function openRing(r: Ring): Ring {
  if (!r.closed && (!r.pairs.length || r.pairs.at(-1)?.gapAfter)) return r;
  const pairs = r.pairs.slice();
  const i = pairs.length - 1;
  pairs[i] = { ...pairs[i], gapAfter: true };
  return reconcileClosure(r, { ...r, closed: false, pairs });
}

export function lockable(r: Ring, ids: string[]) {
  return ids.filter((id) => id !== r.closure?.from && id !== r.closure?.to);
}

export function toggleLock(r: Ring, ids: string[]): Ring {
  const available = lockable(r, ids);
  if (!available.length) return r;
  const locked = !available.every((id) => r.pairs.some((p) => p.id === id && p.locked));
  return { ...r, pairs: r.pairs.map((p) => (available.includes(p.id) ? { ...p, locked } : p)) };
}

export function reposition(r: Ring, id: string, end: End, point: UV): Ring {
  const i = r.pairs.findIndex((p) => p.id === id);
  const p = r.pairs[i];
  if (!p || (p[end].u === point.u && p[end].v === point.v)) return r;
  const pairs = r.pairs.slice();
  const { id: pointId, original } = p[end];
  pairs[i] = { ...p, [end]: { id: pointId, original, u: point.u, v: point.v, source: "manual" } };
  return { ...r, pairs };
}

export function nudge(
  point: UV,
  key: string,
  shift: boolean,
  width: number,
  height: number,
): UV | null {
  const step = shift ? 10 : 1;
  const du = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
  const dv = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
  if (!du && !dv) return null;
  const u = point.u + du / width;
  return { u: wrap(u), v: Math.max(0, Math.min(1, point.v + dv / height)) };
}
