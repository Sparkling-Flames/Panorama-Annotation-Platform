import type { Manifest, Row } from "../contracts.ts";
import type { Preview } from "../model.ts";

export type Method = "manual" | "model" | "tools" | "oos" | "unknown";

// Every preview starts with "shown". Undo does not erase a past acceptance.
export function previewUsage(previews: readonly Preview[]) {
  return {
    shown: previews.length > 0,
    accepted: previews.some((p) => p.actions.includes("accepted")),
  };
}

// A replay's assist flag only says that this client must not offer a new fit.
// Its original condition lives on the converted response, not the batch or title.
export function isReplay(m: Manifest) {
  return m.notice.version === "LOCAL-REPLAY-NO-HUMAN-CONSENT-IMPORT-TIME-ONLY";
}

export function methodOf({
  manifest,
  task,
  receipts,
}: Pick<Row, "manifest" | "task" | "receipts">): Method {
  if (!isReplay(manifest)) return task.assist ? "tools" : "manual";
  const program = receipts[0]?.revision.program;
  if (task.assist || receipts.some((r) => r.revision.program !== program)) return "unknown";
  switch (program) {
    case "历史转换-v2.1-manual":
      return "manual";
    case "历史转换-v2.1-semi":
      return "model";
    case "历史转换-v2.1-oos":
      return "oos";
    default:
      return "unknown";
  }
}

export function methodsByTask(rows: Row[]) {
  const result = new Map<string, Method>();
  for (const row of rows) {
    const id = row.task.taskId,
      method = methodOf(row),
      prior = result.get(id);
    result.set(id, prior && prior !== method ? "unknown" : method);
  }
  return result;
}
