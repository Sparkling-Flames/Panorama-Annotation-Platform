import { useState, useEffect } from "react";
import type { Job } from "../contracts.ts";
import type { Comparison, Filter } from "../consensus/types.ts";
import type { Project } from "../project/model.ts";
import { request } from "../ui/bridge.ts";
// An explicit classification applies to the record it named, never a replacement revision.
export function currentFilter(reviews: Project["reviews"], job: Job): Filter {
  const previous = reviews?.findLast(
    ({ algorithm: a }) =>
      a.taskId === job.taskId || (job.space && job.space.groupId === a.space?.groupId),
  );
  const targets = previous?.algorithm.filter.targets;
  return targets ? { targets } : {};
}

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
