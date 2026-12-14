import { useEffect, useMemo, useRef, useState } from "react";
import type { Draft } from "../contracts.ts";
import { SaveQueue, type SaveStatus } from "../core/saveQueue.ts";
import { Timer } from "../core/time.ts";
import { request } from "./bridge.ts";

// Mounted per assignment + draft ID. Only one revision and one write queue can be live.
export function useDraft(
  initial: Draft | null,
  editing: boolean,
  halfPair: boolean,
  onSaved: (draft: Draft) => void,
) {
  const [draft, setDraft] = useState(initial);
  const latest = useRef(initial);
  const [state, setState] = useState<SaveStatus>({ kind: "saved" });
  const clock = useMemo(() => (initial ? new Timer(initial.effort) : null), []);
  const queue = useMemo(
    () =>
      new SaveQueue<Draft>(async (value) => {
        await request("save", value);
        onSaved(value);
      }, setState),
    [],
  );
  const active = useRef(editing);

  function persist(change: Partial<Draft>) {
    if (!latest.current || !clock) return;
    const updated = { ...latest.current, ...change, effort: clock.snapshot() };
    latest.current = updated;
    setDraft(updated);
    queue.push(updated);
  }
  function update(change: Partial<Draft>) {
    if (clock && document.hasFocus()) clock.pulse();
    persist(change);
  }
  function pause() {
    if (!clock || !latest.current) return;
    if (!clock.snapshot().sessions.at(-1)?.interrupted || !clock.running()) return;
    clock.pause();
    persist({});
  }
  useEffect(() => {
    window.pano.dirty(halfPair || state.kind !== "saved");
  }, [state, halfPair]);
  useEffect(() => {
    active.current = editing;
    if (!editing) pause();
  }, [editing]);
  useEffect(() => {
    if (!clock) return;
    function interactive(e: Event) {
      if (
        active.current &&
        document.hasFocus() &&
        document.visibilityState === "visible" &&
        e.target instanceof Element &&
        e.target.closest(".annotation-surface, .sheet-form")
      ) {
        clock!.pulse();
      }
    }
    const events = ["pointerdown", "keydown", "wheel"];
    for (const type of events) document.addEventListener(type, interactive, true);
    function hidden() {
      if (document.hidden) pause();
    }
    window.addEventListener("blur", pause);
    document.addEventListener("visibilitychange", hidden);
    const timer = setInterval(() => {
      if (!clock.running() || !active.current) return;
      if (!document.hasFocus() || document.hidden) {
        pause();
        return;
      }
      const was = latest.current?.effort.sessions.at(-1)?.activeMs;
      clock.tick();
      if (was !== clock.snapshot().sessions.at(-1)?.activeMs) persist({});
    }, 5000);
    return () => {
      clearInterval(timer);
      for (const type of events) document.removeEventListener(type, interactive, true);
      window.removeEventListener("blur", pause);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [clock]);
  async function flush() {
    pause();
    await queue.flush();
  }
  return { draft, latest, state, update, flush, retry: () => queue.retry() };
}
