import type { Project } from "../contracts.ts";

// Issuance, receipt and resolution lists only grow. Store their lengths and
// the mutable facts for this image, so a later resolution cannot rewrite a team's history.
export function frameAtSave(project: Project, taskId: string, assetId: string) {
  const assigned = new Set(
    project.packages.flatMap((m) => m.tasks.filter((j) => j.media.id === assetId).map((j) => j.id)),
  );
  return {
    taskId,
    packages: project.packages.length,
    received: project.received.length,
    choices: project.choices.length,
    disabled: project.disabled.filter((id) => assigned.has(id)),
    reported: Object.fromEntries(
      Object.entries(project.reported).filter(([id]) => assigned.has(id)),
    ),
    opened: project.received
      .filter((r) => assigned.has(r.revision.assignmentId) && r.feedbackOpenedAt)
      .map((r) => r.recordId),
  };
}

export function atReview(project: Project, frame: ReturnType<typeof frameAtSave>) {
  const opened = new Set(frame.opened);
  return {
    ...project,
    packages: project.packages.slice(0, frame.packages),
    choices: project.choices.slice(0, frame.choices),
    disabled: frame.disabled,
    reported: frame.reported,
    received: project.received
      .slice(0, frame.received)
      .map((r) =>
        r.feedbackOpenedAt && !opened.has(r.recordId) ? { ...r, feedbackOpenedAt: undefined } : r,
      ),
  };
}
