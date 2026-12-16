import { missingClosure } from "../spaces.ts";
import type { Space } from "../contracts.ts";
import { CLOSURE_EVIDENCE } from "../model.ts";
import type {
  Drawing,
  Endpoint,
  FitHistory,
  FitOptions,
  Pair,
  Preview,
  Ring,
  Snapshot,
  UV,
} from "../model.ts";
import {
  ENGINE_VERSION,
  fit,
  delta,
  isVirtual,
  protectedPair,
  validateRing,
} from "../geometry/index.ts";
import { check, counter, id, incompatible, shape } from "./fields.ts";
import { ceiling, whole } from "../geometry/level.ts";

function uv(value: UV, path: string) {
  check(Number.isFinite(value.u) && value.u >= 0 && value.u < 1, path + ".u");
  check(Number.isFinite(value.v) && value.v >= 0 && value.v <= 1, path + ".v");
}

function endpoint(
  value: Endpoint,
  assist: boolean,
  used: Set<string>,
  path: string,
  derived: boolean,
) {
  shape(value, "id u v source original manual", path);
  if (value.manual !== undefined) {
    check(assist && value.source === "assist", path + ".manual");
    shape(value.manual, "u v", path + ".manual");
    uv(value.manual, path + ".manual");
  }
  check(id(value.id) && !used.has(value.id), path + ".id");
  used.add(value.id);
  uv(value, path);
  shape(value.original, "u v", path + ".original");
  uv(value.original, path + ".original");
  check(
    value.source === "click" ||
      value.source === "manual" ||
      (assist && value.source === "assist") ||
      (derived && value.source === "consensus"),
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
export function checkRing(
  ring: Ring,
  assist: boolean,
  complete: boolean,
  path: string,
  space?: Space,
  derived = false,
) {
  shape(ring, "id closed pairs closure", path);
  check(id(ring.id) && typeof ring.closed === "boolean" && Array.isArray(ring.pairs), path);
  const used = new Set([ring.id]);
  for (const [i, p] of ring.pairs.entries()) {
    const at = path + ".pairs[" + i + "]";
    shape(p, "id top bottom locked gapAfter baseline stroke", at);
    check(id(p.id) && !used.has(p.id), at + ".id");
    used.add(p.id);
    check(p.locked === undefined || typeof p.locked === "boolean", at + ".locked");
    check(p.gapAfter === undefined || typeof p.gapAfter === "boolean", at + ".gapAfter");
    check(
      p.baseline === undefined || (Number.isFinite(p.baseline) && p.baseline > 0),
      at + ".baseline",
    );
    endpoint(p.top, assist, used, at + ".top", derived);
    endpoint(p.bottom, assist, used, at + ".bottom", derived);
    if (p.stroke !== undefined)
      check(
        p.stroke === true &&
          p.top.original.u === p.bottom.original.u &&
          p.top.original.v < p.bottom.original.v,
        at + ".stroke",
      );
  }
  if (ring.closed)
    check(ring.pairs.length >= 3 && !ring.pairs.some((p) => p.gapAfter), path + ".closed");
  const c = ring.closure;
  if (c !== undefined) {
    shape(c, "groupId from to evidence", path + ".closure");
    check(
      space &&
        c.groupId === space.groupId &&
        CLOSURE_EVIDENCE.includes(c.evidence) &&
        ring.pairs.some((_, i) => isVirtual(ring, i)),
      path + ".closure",
      "封口须连接本空间相邻的两个角 / Select adjacent corners for the threshold",
    );
  }
  if (complete) {
    check(
      !missingClosure(ring, space),
      path + ".closure",
      "请选择相邻两角，确认可见或推测的封口 / Confirm a visible or inferred threshold between adjacent corners",
    );
    const first = validateRing(ring)[0];
    if (first) throw new Error(`${first.zh} / ${first.en} (${path} ${first.ids.join(", ")})`);
  }
}

function checkSelection(options: FitOptions, ring: Ring, path: string, space?: Space) {
  const pairs = ring.pairs;
  shape(options, "axis edges method keep peer", path);
  const { method, keep, edges } = options;
  if (options.peer !== undefined) {
    const peer = shape<NonNullable<FitOptions["peer"]>>(
      options.peer,
      "revisionId angle",
      path + ".peer",
    );
    check(
      space?.kind === "doorway" &&
        ring.closure &&
        method === "straighten" &&
        id(peer.revisionId) &&
        Number.isFinite(peer.angle) &&
        Math.abs(peer.angle) <= Math.PI / 4,
      path + ".peer",
    );
  }
  check(
    method === undefined ||
      method === "gentle" ||
      method === "range" ||
      method === "right" ||
      method === "straighten",
    path + ".method",
    incompatible,
  );
  if (keep !== undefined)
    check(
      (method === "gentle" || method === "range") && pairs.some((p) => p.id === keep),
      path + ".keep",
    );
  if (method === "right") check(!options.axis && edges?.length === 2, path + ".edges");
  if (method === "straighten") check(options.axis === undefined && edges === undefined, path);
  if (method === "gentle" && edges)
    check(edges.length === 2 && (!keep || edges[1] === keep), path + ".edges");
  if (options.axis !== undefined)
    check(
      pairs.some((p, i) => p.id === options.axis && !isVirtual(ring, i)),
      path + ".axis",
    );
  if (options.edges === undefined) return;
  check(Array.isArray(options.edges) && options.edges.length, path + ".edges");
  const selected = new Set(options.edges);
  const mask = pairs.map((p, i) => selected.has(p.id) && !isVirtual(ring, i));
  const runs = mask.filter((on, i) => on && !mask[(i + pairs.length - 1) % pairs.length]);
  check(mask.filter(Boolean).length === options.edges.length && runs.length <= 1, path + ".edges");
  return mask.map((on, i) => on || mask[(i + pairs.length - 1) % pairs.length]);
}

function sameUV(a: UV, b: UV) {
  return a.u === b.u && a.v === b.v;
}

// Check that a preview still identifies the same observations. Never infer
// acceptance from a coordinate match or substitute a new result for the recorded fit.
function sameManual(a: Endpoint, b: Endpoint) {
  return a.manual && b.manual ? sameUV(a.manual, b.manual) : a.manual === b.manual;
}
function compareRings(input: Ring, output: Ring, path: string, exact = false, movable?: boolean[]) {
  check(
    input.id === output.id &&
      input.closed === output.closed &&
      input.closure?.groupId === output.closure?.groupId &&
      input.closure?.from === output.closure?.from &&
      input.closure?.to === output.closure?.to &&
      input.closure?.evidence === output.closure?.evidence &&
      input.pairs.length === output.pairs.length,
    path,
  );
  for (const [i, p] of input.pairs.entries()) {
    const q = output.pairs[i];
    check(
      p.id === q.id &&
        (!exact || p.baseline === q.baseline) &&
        p.stroke === q.stroke &&
        !!p.locked === !!q.locked &&
        !!p.gapAfter === !!q.gapAfter,
      path,
    );
    for (const side of ["top", "bottom"] as const) {
      const a = p[side],
        b = q[side];
      check(a.id === b.id && sameUV(a.original, b.original), path);
      if (exact || protectedPair(input, p.id) || movable?.[i] === false)
        check(sameUV(a, b) && a.source === b.source && sameManual(a, b), path);
      else if (!sameUV(a, b)) check(b.source === "assist", path + ".source");
    }
  }
}

export function checkPreviews(
  { previews, blockedFits, ring }: FitHistory & { ring: Ring },
  assist: boolean,
  parent: string,
  sequence?: number,
  space?: Space,
  levelEnabled = false,
  derived = false,
) {
  check(blockedFits === undefined || (assist && counter(blockedFits)), parent + ".blockedFits");
  const path = parent + ".previews";
  check(Array.isArray(previews) && (assist || !previews.length), path);
  const seen = new Map<string, Preview>();
  const origins = new Map(ring.pairs.map((p) => [p.id, p]));
  let previous = 0;
  for (const [i, p] of previews.entries()) {
    const at = path + "[" + i + "]";
    shape(p, "id input output options sequence angle engine actions", at);
    check(id(p.id) && !seen.has(p.id), at + ".id");
    seen.set(p.id, p);
    const legacy = p.engine === "manhattan-1" && !p.options?.method;
    check(p.engine === ENGINE_VERSION || legacy, at + ".engine", incompatible);
    check(
      counter(p.sequence) &&
        p.sequence >= previous &&
        (sequence === undefined || p.sequence <= sequence),
      at + ".sequence",
    );
    previous = p.sequence;
    check(Number.isFinite(p.angle), at + ".angle");
    checkRing(p.input, assist, true, at + ".input", space, derived);
    checkRing(p.output, assist, true, at + ".output", space, derived);
    check(p.input.id === ring.id, at + ".input.id");
    for (const q of p.input.pairs) {
      const prior = origins.get(q.id);
      if (prior)
        check(
          prior.stroke === q.stroke &&
            prior.top.id === q.top.id &&
            prior.bottom.id === q.bottom.id &&
            sameUV(prior.top.original, q.top.original) &&
            sameUV(prior.bottom.original, q.bottom.original),
          at + ".input.original",
        );
      else origins.set(q.id, q);
    }
    const level = p.options?.level;
    let expected, movable;
    if (level !== undefined) {
      shape(p.options, "level", at + ".options");
      shape(level, "height from", at + ".level");
      const base = seen.get(level.from);
      check(
        !legacy &&
          levelEnabled &&
          !space &&
          base &&
          base !== p &&
          whole(base) &&
          base.actions[1] === "accepted" &&
          p.sequence > base.sequence &&
          Number.isFinite(level.height) &&
          level.height > 1,
        at + ".level",
      );
      compareRings(base.output, p.input, at + ".level.input", true);
      expected = { ok: true, angle: base.angle, ring: ceiling(base.output, level.height) };
    } else {
      movable = checkSelection(p.options, p.input, at + ".options", space);
      expected = fit(p.input, p.options);
    }
    compareRings(p.input, p.output, at + ".output", false, movable);
    // Verify the recorded proposal against its own input, never against the edited final.
    check(
      expected.ok && Math.abs(expected.angle - p.angle) < 1e-9,
      at + ".angle",
      "规整方向与原稿不符 / Inconsistent fit direction",
    );
    check(
      expected.ring.pairs.every(
        (pair, i) =>
          (legacy || pair.baseline === p.output.pairs[i].baseline) &&
          (["top", "bottom"] as const).every((side) => {
            const observed = p.output.pairs[i][side],
              point = pair[side];
            return (
              point.source === observed.source &&
              (legacy ? observed.manual === undefined : sameManual(point, observed)) &&
              Math.abs(delta(point.u, observed.u)) < 1e-9 &&
              Math.abs(point.v - observed.v) < 1e-9
            );
          }),
      ),
      at + ".output",
      "规整结果与所选墙段不符 / Inconsistent fit output",
    );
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
  let lastAccepted: string | undefined;
  for (const p of previews) {
    const action = p.actions.at(-1);
    const live = action === "shown" || action === "accepted" || action === "redone";
    if (live && p.options.level) check(lastAccepted === p.options.level.from, path + ".level.from");
    if (live && action !== "shown") lastAccepted = p.id;
  }
  return seen;
}

// Only current endpoints still labelled "assist" need a matching accepted
// observation. A later manual move may change one endpoint independently.
export function checkOrigins(ring: Ring, previews: Preview[], inherited?: Pair) {
  const accepted = new Map<string, Endpoint>();
  // A restored turn may already contain points fitted by its original author.
  if (inherited) {
    for (const point of [inherited.top, inherited.bottom])
      if (point.source === "assist") accepted.set(point.id, point);
  }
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
        source &&
          sameUV(source, point) &&
          sameUV(source.original, point.original) &&
          sameManual(source, point),
        point.id,
        "找不到与该端点对应的采纳记录 / Missing accepted preview for endpoint",
      );
    }
  }
}

export function checkDrawing(d: Drawing, assist: boolean, space?: Space, levelEnabled = false) {
  shape(d, "ring sequence past future previews blockedFits depthViewed", "drawing");
  check(counter(d.sequence), "drawing.sequence");
  checkRing(d.ring, assist, false, "drawing.ring", space);
  const seen = checkPreviews(d, assist, "drawing", d.sequence, space, levelEnabled);
  const shown = d.previews.at(-1);
  if (shown?.actions.at(-1) === "shown" && shown.options.level)
    check(d.past.at(-1)?.assistId === shown.options.level.from, "drawing.level");
  for (const key of ["past", "future"] as const) {
    const list: Snapshot[] = d[key];
    check(Array.isArray(list), "drawing." + key);
    for (let i = list.length - 1; i >= 0; i--) {
      const s = list[i];
      const path = "drawing." + key + "[" + i + "]";
      shape(s, "ring assistId", path);
      checkRing(s.ring, assist, false, path + ".ring", space);
      check(s.ring.id === d.ring.id, path + ".ring.id");
      if (s.assistId !== undefined) {
        const preview = seen.get(s.assistId);
        const action = preview?.actions.at(-1);
        const past = key === "past";
        check(
          preview && (past ? action === "accepted" || action === "redone" : action === "undone"),
          path + ".assistId",
        );
        seen.delete(s.assistId);
        if (preview.options.level && past)
          check(list[i - 1]?.assistId === preview.options.level.from, path + ".level");
        // Manual edits have their own steps. Only compare the two rings of this assist.
        const adjacent = list[i + 1]?.ring ?? d.ring;
        compareRings(preview.input, past ? s.ring : adjacent, path, true);
        compareRings(preview.output, past ? adjacent : s.ring, path, true);
      }
    }
  }
  // A manual edit can discard redo history, but an active assist must remain undoable.
  for (const preview of seen.values()) {
    const action = preview.actions.at(-1);
    check(action !== "accepted" && action !== "redone", "drawing.past.assistId");
  }
}
