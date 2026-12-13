/** Leave one eligible first submission out before recomputing the full consensus. */
import type { Row } from "../../src/contracts.ts";
import { compare } from "../../src/consensus/index.ts";
import { methodsByTask } from "../../src/project/method.ts";
import { project } from "../../src/geometry/projection.ts";
import { positions } from "./geometry.ts";
import { arcTeam } from "./arc_inputs.ts";

export function withheld(rows: Row[], task: string, traceAll = false) {
  if (methodsByTask(rows).get(task) !== "manual") throw Error("Only a manual source is allowed");
  const full = compare(rows, task);
  if (full.N < 4) return [];
  if (new Set(full.inputs.map((v) => v.participantId)).size !== full.N)
    throw Error("Duplicate participant");
  return full.inputs.map((who) => {
    const others = rows.filter((r) => r.manifest.participantId !== who.participantId);
    const train = arcTeam(others, task, "straighten", undefined, traceAll);
    const expected = full.inputs.filter((p) => p !== who);
    if (
      train.n !== expected.length ||
      train.members.some(
        (p) =>
          !expected.some(
            (m) =>
              m.participantId === p.person &&
              m.recordId === p.record &&
              m.revisionId === p.revision,
          ),
      )
    )
      throw Error("Changed other first submissions");
    if (train.ledger.some((g) => g.sources.some((m) => m.person === who.participantId)))
      throw Error("Test voted");
    delete train.calibration;
    const test = { xy: positions(who.ring), heights: who.ring.pairs.map((p) => project(p)!.h) };
    return { train, test };
  });
}
