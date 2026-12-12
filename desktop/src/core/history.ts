import type { Drawing, FitOptions, Preview, PreviewAction, Ring, Snapshot } from "../model.ts";

export function pending(d: Drawing) {
  const last = d.previews.at(-1);
  if (
    last &&
    last.actions.at(-1) === "shown" &&
    last.sequence === d.sequence &&
    last.input.id === d.ring.id
  )
    return last;
}

function record(d: Drawing, id: string, action: PreviewAction): Drawing {
  return {
    ...d,
    previews: d.previews.map((p) => (p.id === id ? { ...p, actions: [...p.actions, action] } : p)),
  };
}

export function discard(d: Drawing, action: "invalidated" | "dismissed" | "interrupted"): Drawing {
  const p = pending(d);
  return p ? record(d, p.id, action) : d;
}

export function recordPreview(
  d: Drawing,
  options: FitOptions,
  result: { ring: Ring; angle: number },
  engine: string,
  enabled: boolean,
): Drawing {
  if (!enabled || !d.ring.closed || result.ring.id !== d.ring.id) return d;
  const preview: Preview = {
    id: crypto.randomUUID(),
    input: d.ring,
    output: result.ring,
    options,
    angle: result.angle,
    engine,
    sequence: d.sequence,
    actions: ["shown"],
  };
  return { ...d, previews: [...discard(d, "invalidated").previews, preview] };
}

function snapshot(ring: Ring, assistId?: string): Snapshot {
  return assistId ? { ring, assistId } : { ring };
}

function push(d: Drawing, ring: Ring, id?: string): Drawing {
  return {
    ...d,
    ring,
    sequence: d.sequence + 1,
    past: [...d.past, snapshot(d.ring, id)],
    future: [],
  };
}

export function accept(d: Drawing, id: string, enabled: boolean): Drawing {
  const p = pending(d);
  if (!enabled || !p || p.id !== id) return d;
  return push(record(d, p.id, "accepted"), p.output, id);
}

export function commit(d: Drawing, ring: Ring): Drawing {
  if (d.ring === ring || d.ring.id !== ring.id) return d;
  return push(discard(d, "invalidated"), ring);
}

function step(d: Drawing, from: "past" | "future", to: "past" | "future"): Drawing {
  const target = d[from].at(-1);
  if (!target) return d;
  const current = discard(d, "invalidated");
  const logged = target.assistId
    ? record(current, target.assistId, from === "past" ? "undone" : "redone")
    : current;
  return {
    ...logged,
    ring: target.ring,
    sequence: d.sequence + 1,
    [from]: d[from].slice(0, -1),
    [to]: [...d[to], snapshot(d.ring, target.assistId)],
  };
}

export const undo = (d: Drawing) => step(d, "past", "future");
export const redo = (d: Drawing) => step(d, "future", "past");
