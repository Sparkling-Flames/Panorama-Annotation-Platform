import type { Job, Row } from "../contracts.ts";
import type { Comparison, Filter } from "../consensus/types.ts";
import { selectTeam } from "../consensus/selection.ts";
import { methodsByTask } from "./method.ts";
import type { Project } from "./model.ts";

// A classification applies to the record it named, never a replacement revision.
export function currentFilter(reviews: Project["reviews"], job: Job): Filter {
  const previous = reviews?.findLast(
    ({ algorithm: a }) =>
      a.taskId === job.taskId || (job.space && job.space.groupId === a.space?.groupId),
  );
  const targets = previous?.algorithm.filter.targets;
  return targets ? { targets } : {};
}

export function initialTargets(image: Row[], reviews: Project["reviews"]) {
  const methods = methodsByTask(image);
  const jobs = new Map(image.filter((r) => !r.task.source).map(({ task }) => [task.taskId, task]));
  return [...jobs.values()].map((job) => ({
    ...job,
    filter: currentFilter(reviews, job),
    method: methods.get(job.taskId)!,
  }));
}

export function imageTargets(image: Row[], reviews: Project["reviews"]) {
  return initialTargets(image, reviews)
    .map((job) => ({ ...job, n: selectTeam(image, job.taskId, job.filter).N }))
    .sort((a, b) => b.n - a.n);
}

// Compute eligibility before filtering the progress table by batch or participant.
export function pendingReviews(rows: Row[], reviews: Project["reviews"]) {
  const pending = new Map<string, string>();
  const saved = Map.groupBy(reviews ?? [], (r) => r.algorithm.taskId);
  for (const image of Map.groupBy(rows, (r) => r.task.media.id).values()) {
    for (const { taskId, filter } of initialTargets(image, reviews)) {
      const reviewed = new Set(
        saved.get(taskId)?.flatMap(({ expert, algorithm }) =>
          expert.state === "open" ? [] : algorithm.inputs.map((i) => i.recordId),
        ),
      );
      for (const input of selectTeam(image, taskId, filter).inputs) {
        if (!reviewed.has(input.recordId)) pending.set(input.assignmentId, input.recordId);
      }
    }
  }
  return pending;
}

// Removing one voter must not promote an excluded version or another assignment.
export function peerFilter(group: Comparison, recordId: string): Filter {
  return {
    ...group.filter,
    assignmentIds: group.inputs.filter((i) => i.recordId !== recordId).map((i) => i.assignmentId),
  };
}
