import type { FeedbackPlan, IssuePlan, Job, Manifest, Media, Policy } from "../contracts.ts";
import { FORMAT } from "../contracts.ts";
import { participantCode } from "../validation/fields.ts";
import { requirements, validPolicy } from "../validation/manifest.ts";
import { DOOR_AXIS, spaceKey } from "../spaces.ts";
import { checkPlan } from "../validation/spaces.ts";
import type { Project } from "./model.ts";
import { rows } from "./rows.ts";
import { isReplay } from "./method.ts";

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

export function matchesInitialPolicy(
  task: Job,
  policy: Policy & Pick<IssuePlan, "spaces" | "level" | "withDepth">,
  manifest: Manifest,
) {
  const { spaces } = policy;
  const group = manifest.tasks;
  if (spaces) {
    if (
      (spaces.kind === "doorway" && policy.assist && !manifest.requires.includes(DOOR_AXIS)) ||
      group.length !== spaces.targets.length ||
      !group.every(({ space }, i) => {
        const t = spaces.targets[i];
        return (
          space?.kind === spaces.kind &&
          t.label === space.label &&
          t.anchor.u === space.anchor.u &&
          t.anchor.v === space.anchor.v
        );
      })
    )
      return false;
  } else if (task.space) return false;
  return (
    !task.source &&
    task.purpose === policy.purpose &&
    task.assist === policy.assist &&
    task.level === policy.level &&
    !!task.depth === !!policy.withDepth &&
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
  const { spaces } = plan;
  if (spaces) checkPlan(spaces);
  type Target = Pick<Job, "taskId" | "space">;
  const priorTasks = new Map<string, Target[]>();
  const assigned = new Map<string, Set<string>>();
  for (const manifest of project.packages) {
    if (isReplay(manifest)) continue;
    const people = assigned.get(manifest.participantId) ?? new Set<string>();
    const group = manifest.tasks;
    for (const task of spaces ? group.slice(0, 1) : group) {
      if (
        !matchesInitialPolicy(
          task,
          { ...policy, spaces, level: plan.level, withDepth: plan.withDepth },
          manifest,
        )
      )
        continue;
      priorTasks.set(
        task.media.id,
        (spaces ? group : [task]).map(({ taskId, space }) =>
          space ? { taskId, space } : { taskId },
        ),
      );
      people.add(task.media.id);
    }
    assigned.set(manifest.participantId, people);
  }
  const notice = project.packages.find((m) => !isReplay(m) && m.notice.text === plan.notice)
    ?.notice ?? {
    text: plan.notice,
    version: crypto.randomUUID(),
  };
  const batchId = crypto.randomUUID();
  const grouped = new Map<string, Map<string, Job[]>>();
  let sharedImage: string | undefined;
  for (const { participantId, assetIds } of plan.allocations) {
    if (!participantCode(participantId)) {
      throw new Error("参与者代号无效 / Invalid participant code");
    }
    if (!Array.isArray(assetIds) || !assetIds.length)
      throw new Error("请分配图片 / Assign an image");
    const tasks = grouped.get(participantId) ?? new Map<string, Job[]>();
    for (const id of assetIds) {
      if (tasks.has(id)) continue;
      const asset = assets.get(id);
      if (!asset) throw new Error("图片不在当前项目中 / Unknown project image");
      if (plan.withDepth && (!asset.depth || !policy.assist || spaces))
        throw Error(
          "深度参考仅限有配对深度的单室辅助任务 / Depth requires paired single-room assisted tasks",
        );
      if (assigned.get(participantId)?.has(id)) {
        throw new Error(
          `${participantId} 已获分配同一任务，请重发原包 / Already assigned. Resend the original package`,
        );
      }
      if (spaces) {
        sharedImage ??= id;
        if (id !== sharedImage)
          throw new Error("多空间须选择同一张图 / Select a single image for all spaces");
      }
      let targets = priorTasks.get(id);
      if (!targets) {
        const groupId = crypto.randomUUID();
        targets = spaces
          ? spaces.targets.map(({ label, anchor }, i) => ({
              taskId: crypto.randomUUID(),
              space: { groupId, kind: spaces.kind, key: spaceKey(i), label, anchor: { ...anchor } },
            }))
          : [{ taskId: crypto.randomUUID() }];
        priorTasks.set(id, targets);
      }
      tasks.set(
        id,
        targets.map((t) => ({
          ...policy,
          ...(plan.level && !spaces && policy.assist ? { level: true as const } : {}),
          ...t,
          media: publicMedia(asset),
          ...(plan.withDepth ? { depth: asset.depth } : {}),
          id: crypto.randomUUID(),
        })),
      );
    }
    grouped.set(participantId, tasks);
  }
  return Array.from(grouped, ([person, tasks]) =>
    pack(project.id, person, batchId, notice, [...tasks.values()].flat()),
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
    ...(row.task.level ? { level: true as const } : {}),
    ...(row.task.space ? { space: row.task.space } : {}),
    media: publicMedia(row.task.media),
    ...(row.task.depth ? { depth: row.task.depth } : {}),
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
