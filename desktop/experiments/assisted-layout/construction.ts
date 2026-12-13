// Synthetic identification check. Two completely separate, invented three-person panels.
import { row, corner } from "../../tests/rows.ts";
import { unproject } from "../../src/geometry/projection.ts";
import { arcTeam } from "./arc_inputs.ts";
import type { XY } from "./geometry.ts";

function rectangle(phi: number, angle: number, shift: number): XY[] {
  const d = Math.PI / 180;
  // Add the angles before evaluating sin/cos. The common rays then have
  // identical floating-point inputs in both panels.
  return [180 + phi, -phi, phi, 180 - phi].map((bearing) => {
    const t = (bearing + angle) * d;
    return [shift + Math.SQRT2 * Math.cos(t), Math.SQRT2 * Math.sin(t)];
  });
}
function panel(scale: number, phi: number) {
  const a: XY[] = [
    [-0.997, -0.997],
    [1, -1],
    [0.997, 0.997],
    [-1, 1],
  ].map(([x, z]) => [x * scale, z * scale]);
  const people = [a, rectangle(phi, 47 - phi, 0.04), rectangle(phi, phi - 47, 0.04)].map(
    (xy, i) => {
      const r = row("ABC"[i]);
      r.selected!.revision.ring.pairs = xy.map(([x, z], j) => {
        const { top, bottom } = unproject(x, z, 2);
        return corner(j, top.u, top.v, bottom.v);
      });
      return r;
    },
  );
  return arcTeam(people, "room", "straighten", undefined, true);
}
process.stdout.write(JSON.stringify([panel(0.985, 44.4), panel(1.01, 45.399)]));
