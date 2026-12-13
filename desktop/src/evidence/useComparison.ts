import { useState, useEffect } from "react";
import type { Comparison, Filter } from "../consensus/types.ts";
import { request } from "../ui/bridge.ts";

// Pairwise matching runs in the project's file worker. Ignore a reply for
// another task or filter even if the user navigates before the worker returns.
export function useComparison(
  taskId: string,
  filter: Filter,
  saved?: Comparison,
): { value?: Comparison; error?: string } {
  const [result, set] = useState<{
    filter: Filter;
    taskId: string;
    value?: Comparison;
    error?: string;
  }>();
  useEffect(() => {
    if (saved || !taskId) return;
    let current = true;
    request<Comparison>("compare", { taskId, filter }).then(
      (value) => {
        if (current) set({ taskId, filter, value });
      },
      (error) => {
        if (current) set({ taskId, filter, error: error.message });
      },
    );
    return () => {
      current = false;
    };
  }, [taskId, filter, saved]);
  if (saved) return { value: saved };
  return result?.taskId === taskId && result.filter === filter ? result : {};
}
