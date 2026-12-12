import type {
  FeedbackPlan,
  IssuePlan,
  Job,
  Manifest,
  Media,
  Policy,
  Project,
} from "../contracts.ts";
import { FORMAT } from "../contracts.ts";
import { participantCode } from "../validation/fields.ts";
import { requirements, validPolicy } from "../validation/manifest.ts";
import { rows } from "./rows.ts";

// Explicit boundary: the internal name (or any future private metadata) never leaves the project.
function publicMedia(asset: Media): Media {
  const { id, file, width, height, bytes, mime } = asset;
  return { id, file, width, height, bytes, mime };
}

function policyOf(input: Policy): Policy {
  if (!validPolicy(input)) {
    throw new Error("请检查任务目标和作答条件 / Check the target and assignment policy");
  }
  const { purpose, assist, target, instruction } = input;
  return { purpose, assist, target: target.trim(), instruction };
}

export function matchesInitialPolicy(task: Job, policy: Policy) {
  return (
    !task.source &&
    task.purpose === policy.purpose &&
    task.assist === policy.assist &&
    task.target === policy.target &&
    task.instruction === policy.instruction
  );
}

function pack(
  projectId: string,
  participantId: string,
  batchId: string,
  notice: Manifest["notice"],
  tasks: Job[],
): Manifest {
  return {
    format: "panotask",
    version: FORMAT,
    projectId,
    participantId,
    batchId,
    packageId: crypto.randomUUID(),
    requires: requirements(tasks),
    notice: { ...notice },
    tasks,
  };
}

export function issue(project: Project, plan: IssuePlan): Manifest[] {
  const policy = policyOf(plan);
  if (typeof plan.notice !== "string" || !plan.notice.trim()) {
    throw new Error("请填写参与者告知 / A participant notice is required");
  }
  if (!Array.isArray(plan.allocations) || !plan.allocations.length) {
    throw new Error("请选择参与者和图片 / Assign images to participants");
  }
  const assets = new Map(project.assets.map((asset) => [asset.id, asset]));
  const priorTasks = new Map<string, string>();
  const assigned = new Map<string, Set<string>>();
  for (const manifest of project.packages) {
    const people = assigned.get(manifest.participantId) ?? new Set<string>();
    for (const task of manifest.tasks) {
      if (!matchesInitialPolicy(task, policy)) continue;
      priorTasks.set(task.media.id, task.taskId);
      people.add(task.media.id);
    }
    assigned.set(manifest.participantId, people);
  }
  const notice = project.packages.find((m) => m.notice.text === plan.notice)?.notice ?? {
    text: plan.notice,
    version: crypto.randomUUID(),
  };
  const batchId = crypto.randomUUID();
  const grouped = new Map<string, Map<string, Job>>();
  for (const { participantId, assetIds } of plan.allocations) {
    if (!participantCode(participantId)) {
      throw new Error("参与者代号无效 / Invalid participant code");
    }
    if (!Array.isArray(assetIds) || !assetIds.length)
      throw new Error("请分配图片 / Assign an image");
    const tasks = grouped.get(participantId) ?? new Map<string, Job>();
    for (const id of assetIds) {
      if (tasks.has(id)) continue;
      const asset = assets.get(id);
      if (!asset) throw new Error("图片不在当前项目中 / Unknown project image");
      if (assigned.get(participantId)?.has(id)) {
        throw new Error(
          `${participantId} 已获分配同一任务，请重发原包 / Already assigned. Resend the original package`,
        );
      }
      const taskId = priorTasks.get(id) ?? crypto.randomUUID();
      priorTasks.set(id, taskId);
      tasks.set(id, { ...policy, media: publicMedia(asset), taskId, id: crypto.randomUUID() });
    }
    grouped.set(participantId, tasks);
  }
  return Array.from(grouped, ([person, tasks]) =>
    pack(project.id, person, batchId, notice, [...tasks.values()]),
  );
}

export function feedback(project: Project, plan: FeedbackPlan): Manifest {
  if (typeof plan.feedback !== "string" || !plan.feedback.trim()) {
    throw new Error("请填写返工说明 / Add feedback for this revision");
  }
  const receipt = project.received.find((r) => r.recordId === plan.recordId);
  const row = receipt && rows(project).find((r) => r.task.id === receipt.revision.assignmentId);
  if (!receipt || !row || row.status !== "received") {
    throw new Error("原答不存在、已停用或仍待核实 / The source is missing, disabled or unresolved");
  }
  const task: Job = {
    id: crypto.randomUUID(),
    taskId: crypto.randomUUID(),
    ...policyOf(row.task),
    media: publicMedia(row.task.media),
    source: {
      assignmentId: row.task.id,
      revisionId: receipt.revision.id,
      recordId: receipt.recordId,
      ring: structuredClone(receipt.revision.ring),
      feedback: plan.feedback.trim(),
    },
  };
  return pack(project.id, row.manifest.participantId, crypto.randomUUID(), row.manifest.notice, [
    task,
  ]);
}
