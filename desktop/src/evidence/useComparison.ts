import { useState, useEffect } from "react";
import type { Job, Row } from "../contracts.ts";
import type { Comparison, Filter } from "../consensus/types.ts";
import { selectTeam } from "../consensus/selection.ts";
import { methodsByTask } from "../project/method.ts";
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

// Rank targets for one image only. This is the default first-submission count,
// independent of any personal overlay or custom comparison in progress.
export function imageTargets(image: Row[], reviews: Project["reviews"]) {
  const methods = methodsByTask(image);
  const jobs = new Map(image.filter((r) => !r.task.source).map(({ task }) => [task.taskId, task]));
  return [...jobs.values()]
    .map((job) => {
      const filter = currentFilter(reviews, job);
      const n = selectTeam(image, job.taskId, filter).N;
      return { ...job, filter, n, method: methods.get(job.taskId)! };
    })
    .sort((a, b) => b.n - a.n);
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
