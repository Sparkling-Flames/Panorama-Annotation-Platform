/** Synthetic-only, no project argument or writes. The same desktop path as the historical study. */
import { readFileSync } from "node:fs";
import { row, corner } from "../../tests/rows.ts";
import { validateRing } from "../../src/geometry/validation.ts";
import { arcTeam } from "./arc_inputs.ts";

type Click = [number, number, number];
const cases: Click[][][] = JSON.parse(readFileSync(0, "utf8"));
const samples = cases.map((people) => {
  const rows = people.map((points, i) => {
    const r = row("synthetic-" + i);
    const ring = r.selected!.revision.ring;
    ring.pairs = points.map(([u, t, b], k) => corner(k, u, t, b));
    const issues = validateRing(ring);
    if (issues.length) throw Error("Invalid synthetic source " + issues[0].code);
    return r;
  });
  const s = arcTeam(rows, "room", "straighten", undefined, process.argv.includes("--trace"));
  if (s.n !== rows.length) throw Error("Unaccounted synthetic voter");
  return s;
});
process.stdout.write(JSON.stringify({ samples }));
