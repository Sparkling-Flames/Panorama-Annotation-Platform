import type { Effort } from "../contracts.ts";

// One session covers focused interactions on one editable assignment.
// A persisted open interval is treated as interrupted if this process disappears.
export class Timer {
  private effort: Effort;
  private previous?: { mono: number; wall: number };
  private lastActive = 0;
  constructor(effort: Effort) {
    this.effort = structuredClone(effort);
  }
  private advance(mono: number, wall: number) {
    if (!this.previous) return;
    const sample = this.effort.sessions.at(-1)!;
    const delta = mono - this.previous.mono;
    const elapsed = wall - this.previous.wall;
    // A suspended monotonic clock or manual clock reset must not add a work shift.
    if (delta < 0 || elapsed < 0 || Math.abs(elapsed - delta) > 2500) sample.anomaly = true;
    else
      sample.activeMs += Math.max(0, Math.min(mono, this.lastActive + 15000) - this.previous.mono);
    this.previous = { mono, wall };
  }
  pulse(mono = performance.now(), wall = Date.now()) {
    if (!this.previous) {
      this.effort.sessions.push({ activeMs: 0, interrupted: true, anomaly: false });
      this.previous = { mono, wall };
    } else this.advance(mono, wall);
    this.lastActive = mono;
  }
  tick(mono = performance.now(), wall = Date.now()) {
    this.advance(mono, wall);
    return this.effort.sessions.at(-1)?.activeMs;
  }
  pause(mono = performance.now(), wall = Date.now()) {
    if (!this.previous) return;
    this.advance(mono, wall);
    this.effort.sessions.at(-1)!.interrupted = false;
    this.previous = undefined;
  }
  running() {
    return this.previous !== undefined;
  }
  snapshot() {
    return structuredClone(this.effort);
  }
}
