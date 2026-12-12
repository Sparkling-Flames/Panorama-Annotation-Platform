import { delta, wrap } from "../geometry/index.ts";
import type { Input, Member } from "./types.ts";

export const algorithm = {
  version: "corner-1",
  skipDegrees: 7.5,
  minimumPeople: 3,
  supportFraction: 0.5,
} as const;
const skip = algorithm.skipDegrees;
const epsilon = 1e-9; // degrees, for floating-point ties

// Haversine on the two rays, using the common horizontal midpoint of each pair.
function arc(du: number, a: number, b: number) {
  const h =
    Math.sin(((a - b) * Math.PI) / 2) ** 2 +
    Math.sin(Math.PI * a) * Math.sin(Math.PI * b) * Math.sin(Math.PI * du) ** 2;
  return (Math.asin(Math.min(1, Math.sqrt(h))) * 360) / Math.PI;
}

export function distance(a: Member, b: Member, anchor = false) {
  const du = delta(a.u, b.u);
  const top = arc(du, a.pair.top.v, b.pair.top.v);
  const bottom = arc(du, a.pair.bottom.v, b.pair.bottom.v);
  return anchor ? Math.max(top, bottom) : (top + bottom) / 2;
}

function flag(member: Member, tie: Member["ties"][number]) {
  if (!member.ties.includes(tie)) member.ties.push(tie);
  member.ambiguous = true;
}

// Fix the first ring. Rotating and reversing the second covers every cyclic
// matching, including those which leave the first corner unmatched.
function align(left: Member[], right: Member[], link: (a: Member, b: Member, d: number) => void) {
  const n = left.length,
    m = right.length,
    stride = m + 1;
  const d = left.map((a) => right.map((b) => distance(a, b)));
  const cost = new Float64Array((n + 1) * stride);
  function solve(order: number[]) {
    for (let j = 0; j <= m; j++) cost[n * stride + j] = (m - j) * skip;
    for (let i = n - 1; i >= 0; i--) {
      cost[i * stride + m] = (n - i) * skip;
      for (let j = m - 1; j >= 0; j--) {
        const k = i * stride + j;
        cost[k] = Math.min(
          cost[k + stride] + skip,
          cost[k + 1] + skip,
          cost[k + stride + 1] + d[i][order[j]],
        );
      }
    }
    return cost[0];
  }
  let best = Infinity;
  const orders: number[][] = [];
  for (const direction of [1, -1]) {
    for (let start = 0; start < m; start++) {
      const order = Array.from({ length: m }, (_, j) => (start + direction * j + m) % m);
      const score = solve(order);
      if (score < best - epsilon) {
        best = score;
        orders.length = 0;
      }
      if (score <= best + epsilon) orders.push(order);
    }
  }

  // Traverse only optimal transitions. A different order of skips, or another
  // starting position giving exactly the same partners, is not an ambiguity.
  const partners = new Map<Member, Member | null>();
  function option(a: Member, b: Member | null) {
    if (partners.has(a) && partners.get(a) !== b) flag(a, "alignment");
    partners.set(a, b);
  }
  for (const order of orders) {
    solve(order);
    const reachable = new Uint8Array(cost.length);
    reachable[0] = 1;
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= m; j++) {
        const k = i * stride + j;
        if (!reachable[k]) continue;
        const limit = cost[k] + epsilon;
        if (i < n && cost[k + stride] + skip <= limit) {
          option(left[i], null);
          reachable[k + stride] = 1;
        }
        if (j < m && cost[k + 1] + skip <= limit) {
          option(right[order[j]], null);
          reachable[k + 1] = 1;
        }
        if (i < n && j < m && cost[k + stride + 1] + d[i][order[j]] <= limit) {
          option(left[i], right[order[j]]);
          option(right[order[j]], left[i]);
          reachable[k + stride + 1] = 1;
        }
      }
    }
    if (order !== orders[0]) continue;
    // Lexicographically first optimal sequence in original point indices.
    let x = 0,
      y = 0;
    while (x < n && y < m) {
      const limit = cost[x * stride + y] + epsilon;
      if ((n - x + m - y) * skip <= limit) break; // empty suffix wins a tie
      let i = x,
        chosen = -1;
      for (; i < n; i++) {
        for (let j = y; j < m; j++) {
          const total = (i - x + j - y) * skip + d[i][order[j]] + cost[(i + 1) * stride + j + 1];
          if (total <= limit && (chosen < 0 || order[j] < order[chosen])) chosen = j;
        }
        if (chosen >= 0) break;
      }
      link(left[i], right[order[chosen]], d[i][order[chosen]] / 180);
      x = i + 1;
      y = chosen + 1;
    }
  }
}

export function clusters(inputs: Input[]) {
  // Inputs are sorted by participant, with one selected revision each. Hence
  // integer IDs preserve the lexicographic participant/version/index order.
  const rows = inputs.map(({ participantId, revisionId, recordId, ring }) =>
    ring.pairs.map((pair, index): Member => ({
      participantId,
      recordId,
      revisionId,
      index,
      pair,
      ambiguous: false,
      ties: [],
      u: wrap(pair.top.u + delta(pair.top.u, pair.bottom.u) / 2),
    })),
  );
  const points = rows.flat();
  const ids = new Map(points.map((p, i) => [p, i]));
  const groups = new Map(points.map((p, i) => [i, [p]]));
  // Sparse distance matrix. An absent edge has distance 2, above the merge
  // threshold of 1. This includes every same-person or unmatched pair.
  const links = points.map(() => new Map<number, number>());
  function connect(i: number, j: number, d: number) {
    links[i].set(j, d);
    links[j].set(i, d);
  }
  for (const [i, left] of rows.entries()) {
    for (const right of rows.slice(i + 1))
      align(left, right, (a, b, d) => connect(ids.get(a)!, ids.get(b)!, d));
  }
  const degree = links.map((edges) => edges.size);
  const tied = new Set<Member>();
  const tolerance = epsilon / 180;
  while (true) {
    let best = Infinity,
      a = -1,
      b = -1;
    for (const i of groups.keys()) {
      for (const [j, d] of links[i]) {
        if (i >= j) continue;
        if (d < best - tolerance || (Math.abs(d - best) <= tolerance && i === a && j < b)) {
          best = d;
          a = i;
          b = j;
        }
      }
    }
    if (a < 0) break;
    // Ties across disjoint groups or a full clique do not compete for a member.
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      for (const [z, d] of links[x]) {
        if (z !== y && d <= best + tolerance && (links[y].get(z) ?? 2) > best + tolerance) {
          for (const id of [x, y, z]) groups.get(id)!.forEach((m) => tied.add(m));
        }
      }
    }
    groups.get(a)!.push(...groups.get(b)!);
    groups.delete(b);
    // Complete linkage keeps only common neighbors, at the larger distance.
    for (const [other, d] of links[a]) {
      const second = links[b].get(other);
      if (second !== undefined) connect(a, other, Math.max(d, second));
      else {
        links[other].delete(a);
        links[a].delete(other);
      }
    }
    for (const other of links[b].keys()) links[other].delete(b);
    links[b].clear();
  }
  // Complete linkage guarantees every internal link. An isolated clique has no
  // competing assignment, even when several merge orders have the same cost.
  return [...groups.values()].map((members) => {
    if (members.some((m) => degree[ids.get(m)!] > members.length - 1))
      for (const m of members) if (tied.has(m)) flag(m, "merge");
    return members.sort((a, b) => ids.get(a)! - ids.get(b)!);
  });
}
