import type { Comparison, Wall } from "./types.ts";

export const hasTurn = (w: Wall) => w.people.some((p) => p.kind === "intervening");

// Sort a new list only. Ties retain the candidate's cyclic order.
export function disputedWalls({ ring, walls, N }: Comparison) {
  if (!ring) return [];
  return walls
    .filter((w) => !w.virtual.length && (w.direct.length * 2 < N || hasTurn(w)))
    .sort((a, b) => a.direct.length - b.direct.length);
}
