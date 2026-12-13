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

// Removing one voter must not promote an excluded version or another assignment.
export function peerFilter(group: Comparison, recordId: string): Filter {
  return {
    ...group.filter,
    assignmentIds: group.inputs.filter((i) => i.recordId !== recordId).map((i) => i.assignmentId),
  };
}
