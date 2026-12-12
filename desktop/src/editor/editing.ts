import type { Endpoint, Pair, Ring, UV } from "../model.ts";
import { wrap } from "../geometry/index.ts";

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
const pair = (top: UV, bottom: UV, gapAfter: boolean): Pair => ({
  id: crypto.randomUUID(),
  top: endpoint(top),
  bottom: endpoint(bottom),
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

export function addPair(r: Ring, top: UV, bottom: UV, breakBefore = false): Ring {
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

export function insertPair(r: Ring, edge: Edge, top: UV, bottom: UV): Ring {
  if (!isCurrent(r, edge)) return r;
  const pairs = r.pairs.slice();
  const i = pairs.findIndex((p) => p.id === edge.first);
  pairs.splice(i + 1, 0, pair(top, bottom, !!pairs[i].gapAfter));
  return { ...r, pairs };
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
  return { ...r, closed: r.closed && pairs.length >= 3, pairs };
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
  return { ...r, pairs };
}

export function setStart(r: Ring, id: string): Ring {
  const i = r.pairs.findIndex((p) => p.id === id);
  if (i < 1 || r.pairs.length < 3) return r;
  return { ...r, pairs: [...r.pairs.slice(i), ...r.pairs.slice(0, i)] };
}

export function toggleGap(r: Ring, id: string): Ring {
  if (!edgeRef(r, id)) return r;
  const pairs = r.pairs.map((p) => (p.id === id ? { ...p, gapAfter: !p.gapAfter } : p));
  return { ...r, closed: pairs.length >= 3 && !pairs.some((p) => p.gapAfter), pairs };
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
  return { ...r, closed: false, pairs };
}

export function toggleLock(r: Ring, ids: string[]): Ring {
  const locked = !ids.every((id) => r.pairs.some((p) => p.id === id && p.locked));
  return { ...r, pairs: r.pairs.map((p) => (ids.includes(p.id) ? { ...p, locked } : p)) };
}

export function reposition(r: Ring, id: string, end: End, point: UV): Ring {
  const i = r.pairs.findIndex((p) => p.id === id);
  const p = r.pairs[i];
  if (!p || (p[end].u === point.u && p[end].v === point.v)) return r;
  const pairs = r.pairs.slice();
  pairs[i] = { ...p, [end]: { ...p[end], u: point.u, v: point.v, source: "manual" } };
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
