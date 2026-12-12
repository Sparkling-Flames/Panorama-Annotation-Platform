import type { Drawing, Endpoint, FitOptions, Pair, Preview, Ring, Snapshot, UV } from "../model.ts";
import { ENGINE_VERSION, validateRing } from "../geometry/index.ts";
import { check, counter, id, incompatible, shape } from "./fields.ts";

function uv(value: UV, path: string) {
  check(Number.isFinite(value.u) && value.u >= 0 && value.u < 1, path + ".u");
  check(Number.isFinite(value.v) && value.v >= 0 && value.v <= 1, path + ".v");
}

function endpoint(value: Endpoint, assist: boolean, used: Set<string>, path: string) {
  shape(value, "id u v source original", path);
  check(id(value.id) && !used.has(value.id), path + ".id");
  used.add(value.id);
  uv(value, path);
  shape(value.original, "u v", path + ".original");
  uv(value.original, path + ".original");
  check(
    value.source === "click" || value.source === "manual" || (assist && value.source === "assist"),
    path + ".source",
  );
  if (value.source === "click")
    check(
      sameUV(value, value.original),
      path + ".original",
      "点击坐标与初始记录不符 / Click coordinates differ from the original",
    );
}

// A partial answer may contain unresolved geometry, but never invalid records.
export function checkRing(ring: Ring, assist: boolean, complete: boolean, path: string) {
  shape(ring, "id closed pairs", path);
  check(id(ring.id) && typeof ring.closed === "boolean" && Array.isArray(ring.pairs), path);
  const used = new Set([ring.id]);
  for (const [i, p] of ring.pairs.entries()) {
    const at = path + ".pairs[" + i + "]";
    shape(p, "id top bottom locked gapAfter baseline", at);
    check(id(p.id) && !used.has(p.id), at + ".id");
    used.add(p.id);
    check(p.locked === undefined || typeof p.locked === "boolean", at + ".locked");
    check(p.gapAfter === undefined || typeof p.gapAfter === "boolean", at + ".gapAfter");
    check(
      p.baseline === undefined || (Number.isFinite(p.baseline) && p.baseline > 0),
      at + ".baseline",
    );
    endpoint(p.top, assist, used, at + ".top");
    endpoint(p.bottom, assist, used, at + ".bottom");
  }
  if (ring.closed)
    check(ring.pairs.length >= 3 && !ring.pairs.some((p) => p.gapAfter), path + ".closed");
  if (complete) {
    const first = validateRing(ring)[0];
    if (first) throw new Error(`${first.zh} / ${first.en} (${path} ${first.ids.join(", ")})`);
  }
}

function checkSelection(options: FitOptions, pairs: Pair[], path: string) {
  shape(options, "axis edges", path);
  if (options.axis !== undefined)
    check(
      pairs.some((p) => p.id === options.axis),
      path + ".axis",
    );
  if (options.edges === undefined) return;
  check(Array.isArray(options.edges) && options.edges.length, path + ".edges");
  const selected = new Set(options.edges);
  const mask = pairs.map((p) => selected.has(p.id));
  const runs = mask.filter((on, i) => on && !mask[(i + pairs.length - 1) % pairs.length]);
  check(mask.filter(Boolean).length === options.edges.length && runs.length <= 1, path + ".edges");
  return mask.map((on, i) => on || mask[(i + pairs.length - 1) % pairs.length]);
}

function sameUV(a: UV, b: UV) {
  return a.u === b.u && a.v === b.v;
}

// Check that a preview still identifies the same observations. Never infer
// acceptance from a coordinate match, or recompute a historical fit.
function compareRings(input: Ring, output: Ring, path: string, exact = false, movable?: boolean[]) {
  check(
    input.id === output.id &&
      input.closed === output.closed &&
      input.pairs.length === output.pairs.length,
    path,
  );
  for (const [i, p] of input.pairs.entries()) {
    const q = output.pairs[i];
    check(p.id === q.id && !!p.locked === !!q.locked && !!p.gapAfter === !!q.gapAfter, path);
    for (const side of ["top", "bottom"] as const) {
      const a = p[side],
        b = q[side];
      check(a.id === b.id && sameUV(a.original, b.original), path);
      if (exact || p.locked || movable?.[i] === false)
        check(sameUV(a, b) && a.source === b.source, path);
      else if (!sameUV(a, b)) check(b.source === "assist", path + ".source");
    }
  }
}

export function checkPreviews(
  previews: Preview[],
  ring: Ring,
  assist: boolean,
  path: string,
  sequence?: number,
) {
  check(Array.isArray(previews) && (assist || !previews.length), path);
  const seen = new Map<string, Preview>();
  let previous = 0;
  for (const [i, p] of previews.entries()) {
    const at = path + "[" + i + "]";
    shape(p, "id input output options sequence angle engine actions", at);
    check(id(p.id) && !seen.has(p.id), at + ".id");
    seen.set(p.id, p);
    check(p.engine === ENGINE_VERSION, at + ".engine", incompatible);
    check(
      counter(p.sequence) &&
        p.sequence >= previous &&
        (sequence === undefined || p.sequence <= sequence),
      at + ".sequence",
    );
    previous = p.sequence;
    check(Number.isFinite(p.angle), at + ".angle");
    checkRing(p.input, assist, true, at + ".input");
    checkRing(p.output, assist, true, at + ".output");
    check(p.input.id === ring.id, at + ".input.id");
    const movable = checkSelection(p.options, p.input.pairs, at + ".options");
    compareRings(p.input, p.output, at + ".output", false, movable);
    const actions = p.actions;
    check(Array.isArray(actions) && actions[0] === "shown", at + ".actions");
    if (actions.length === 1) {
      check(
        sequence === p.sequence && i === previews.length - 1,
        at + ".actions",
        "建议尚未处理或已过期 / Unresolved or stale preview",
      );
      compareRings(p.input, ring, at + ".input", true);
    } else if (actions[1] === "accepted") {
      for (let j = 2; j < actions.length; j++) {
        check(actions[j] === (j % 2 === 0 ? "undone" : "redone"), at + ".actions");
      }
    } else {
      check(
        actions.length === 2 && ["invalidated", "dismissed", "interrupted"].includes(actions[1]),
        at + ".actions",
      );
    }
  }
  return seen;
}

// Only current endpoints still labelled "assist" need a matching accepted
// observation. A later manual move may change one endpoint independently.
export function checkOrigins(ring: Ring, previews: Preview[]) {
  const accepted = new Map<string, Endpoint>();
  for (const p of previews) {
    const action = p.actions.at(-1);
    if (action !== "accepted" && action !== "redone") continue;
    for (const pair of p.output.pairs) {
      for (const point of [pair.top, pair.bottom]) {
        if (point.source === "assist") accepted.set(point.id, point);
      }
    }
  }
  for (const pair of ring.pairs) {
    for (const point of [pair.top, pair.bottom]) {
      if (point.source !== "assist") continue;
      const source = accepted.get(point.id);
      check(
        source && sameUV(source, point) && sameUV(source.original, point.original),
        point.id,
        "找不到与该端点对应的采纳记录 / Missing accepted preview for endpoint",
      );
    }
  }
}

export function checkDrawing(d: Drawing, assist: boolean) {
  shape(d, "ring sequence past future previews", "drawing");
  check(counter(d.sequence), "drawing.sequence");
  checkRing(d.ring, assist, false, "drawing.ring");
  const seen = checkPreviews(d.previews, d.ring, assist, "drawing.previews", d.sequence);
  for (const key of ["past", "future"] as const) {
    const list: Snapshot[] = d[key];
    check(Array.isArray(list), "drawing." + key);
    for (const [i, s] of list.entries()) {
      const path = "drawing." + key + "[" + i + "]";
      shape(s, "ring assistId", path);
      checkRing(s.ring, assist, false, path + ".ring");
      check(s.ring.id === d.ring.id, path + ".ring.id");
      if (s.assistId !== undefined) {
        const preview = seen.get(s.assistId);
        check(preview && preview.actions.includes("accepted"), path + ".assistId");
        compareRings(key === "past" ? preview.input : preview.output, s.ring, path, true);
      }
    }
  }
}
