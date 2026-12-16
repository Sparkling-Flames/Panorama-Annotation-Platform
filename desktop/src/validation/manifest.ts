import {
  FORMAT,
  type Job,
  type Depth,
  limits,
  type Manifest,
  type Media,
  type Policy,
  type ResponseItem,
} from "../contracts.ts";
import { checkGroup, checkSpace } from "./spaces.ts";
import { DOOR_AXIS } from "../spaces.ts";
import { checkRing } from "./drawing.ts";
import { check, counter, id, incompatible, participantCode, shape, text } from "./fields.ts";

export function mediaFile(id: string, mime: Media["mime"]) {
  return "media/" + id + (mime === "image/png" ? ".png" : ".jpg");
}

export function checkMediaFields(m: Media, path: string) {
  check(id(m.id), path + ".id");
  check(m.mime === "image/png" || m.mime === "image/jpeg", path + ".mime");
  check(m.file === mediaFile(m.id, m.mime), path + ".file");
  check(
    counter(m.height) && m.height > 0 && counter(m.width) && m.width === m.height * 2,
    path + ".width",
  );
  check(counter(m.bytes) && m.bytes > 0, path + ".bytes");
}

export function checkDepth(d: Depth, m: Media, path: string) {
  shape(d, "id file mime width height bytes photo encoding", path);
  checkMediaFields(d, path);
  check(
    d.encoding === "s2d3d-ray512" &&
      d.photo === m.id &&
      d.id !== m.id &&
      d.bytes <= limits.imageBytes &&
      d.mime === "image/png" &&
      m.mime === "image/png" &&
      d.width === 4096 &&
      d.height === 2048 &&
      d.width === m.width &&
      d.height === m.height,
    path,
  );
}
export function validPolicy({ purpose, assist, target, instruction }: Policy) {
  return (
    (purpose === "trial" || purpose === "formal") &&
    typeof assist === "boolean" &&
    text(target) &&
    typeof instruction === "string"
  );
}

const policyCapability = "policy-1";

export function requirements(tasks: Job[], issued?: string[]) {
  const required = ["single-room"];
  if (tasks.some((t) => t.assist)) required.push("manhattan");
  if (tasks.some((t) => t.level)) required.push("level-1");
  if (tasks.some((t) => t.depth)) required.push("depth-1");
  if (tasks.some((t) => t.source)) required.push("feedback");
  if (tasks.some((t) => t.space)) required.push("spaces-1");
  else if (!issued || issued.includes(policyCapability)) required.push(policyCapability);
  if (
    tasks.length === 2 &&
    tasks[0].assist &&
    tasks[0].space?.kind === "doorway" &&
    (!issued || issued.includes(DOOR_AXIS))
  )
    required.push(DOOR_AXIS);
  return required;
}

// Use the capabilities issued with this pack, including on a later resend.
export function responseContext(
  job: Job,
  manifest: Manifest,
): Pick<ResponseItem, "space" | "policy" | "source"> {
  const { space, purpose, assist, target, instruction, source, level, depth } = job;
  if (!space && !manifest.requires.includes(policyCapability)) return {};
  return {
    ...(space && { space }),
    policy: {
      purpose,
      assist,
      target,
      instruction,
      ...(level && { level }),
      ...(depth && { depthId: depth.id }),
    },
    ...(source
      ? {
          source: {
            assignmentId: source.assignmentId,
            revisionId: source.revisionId,
            recordId: source.recordId,
          },
        }
      : {}),
  };
}

function task(job: Job, path: string) {
  shape(job, "id taskId purpose target instruction assist media source space level depth", path);
  if (job.depth !== undefined) {
    check(job.assist && !job.space, path + ".depth");
    checkDepth(job.depth, job.media, path + ".depth");
  }
  check(
    job.level === undefined || (job.level === true && job.assist && !job.space),
    path + ".level",
  );
  if (job.space !== undefined) checkSpace(job.space, path + ".space");
  check(id(job.id) && id(job.taskId), path + ".id");
  check(validPolicy(job), path + ".policy");
  shape(job.media, "id file mime width height bytes", path + ".media");
  checkMediaFields(job.media, path + ".media");
  const source = job.source;
  if (source !== undefined) {
    shape(source, "assignmentId revisionId recordId ring feedback", path + ".source");
    check(
      id(source.assignmentId) &&
        source.assignmentId !== job.id &&
        id(source.revisionId) &&
        id(source.recordId),
      path + ".source.id",
    );
    check(text(source.feedback), path + ".source.feedback");
    checkRing(
      source.ring,
      job.assist,
      job.space?.kind === "doorway",
      path + ".source.ring",
      job.space,
    );
  }
}

export function validateManifest(value: unknown): Manifest {
  const m = shape<Manifest>(
    value,
    "format version projectId batchId packageId participantId requires notice tasks",
    "manifest",
  );
  check(m.format === "panotask" && m.version === FORMAT, "manifest.version", incompatible);
  check(id(m.projectId) && id(m.batchId) && id(m.packageId), "manifest.id");
  check(participantCode(m.participantId), "participantId");
  shape(m.notice, "version text", "notice");
  check(text(m.notice.version) && text(m.notice.text), "notice");
  check(Array.isArray(m.tasks) && m.tasks.length, "tasks");
  const assigned = new Set<string>(),
    tasks = new Set<string>(),
    assets = new Map<string, Media>();
  for (const [i, job] of m.tasks.entries()) {
    const path = "tasks[" + i + "]";
    task(job, path);
    check(
      !assigned.has(job.id) && !tasks.has(job.taskId),
      path + ".id",
      "分配或任务重复 / Duplicate assignment or task",
    );
    assigned.add(job.id);
    tasks.add(job.taskId);
    const image = job.media,
      known = assets.get(image.id);
    if (known)
      check(
        image.file === known.file && image.bytes === known.bytes && image.width === known.width,
        path + ".media",
        "同一素材记录冲突 / Conflicting media metadata",
      );
    assets.set(image.id, image);
  }
  for (const job of m.tasks) {
    if (job.depth) {
      check(!assets.has(job.depth.id), "depth.id");
      assets.set(job.depth.id, job.depth);
    }
    if (job.source) check(!assigned.has(job.source.assignmentId), "source.assignmentId");
  }
  checkGroup(m.tasks);
  // A pre-existing pack keeps exactly the capabilities it was issued with.
  check(Array.isArray(m.requires), "requires", incompatible);
  const needed = requirements(m.tasks, m.requires);
  check(
    m.requires.length === needed.length && needed.every((x) => m.requires.includes(x)),
    "requires",
    incompatible,
  );
  return m;
}
