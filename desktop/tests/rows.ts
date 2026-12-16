import { CLOCK, INTERACTION, type Job, type Receipt } from "../src/contracts.ts";
import type { Pair, Ring } from "../src/model.ts";
import type { Row } from "../src/project/rows.ts";
import type { Project } from "../src/project/model.ts";

export function imageProject(answers: Row[]): Project {
  return {
    id: answers[0].manifest.projectId,
    name: "Trial",
    assets: [{ ...answers[0].task.media, name: "A.jpg" }],
    received: answers.flatMap((r) => r.receipts),
    packages: [...new Set(answers.map((r) => r.manifest))],
    reported: {},
    choices: [],
    disabled: [],
  };
}

export const basic = [0, 0.25, 0.5, 0.75];
export function corner(i: number, u: number, top = 0.25, bottom = 0.75): Pair {
  const point = (id: string, v: number) => ({
    id,
    u,
    v,
    original: { u, v },
    source: "click" as const,
  });
  return { id: "p" + i, top: point("t" + i, top), bottom: point("b" + i, bottom) };
}

export function row(person: string, us = basic, taskId = "room"): Row {
  const id = person + "-" + taskId;
  const task: Job = {
    id,
    taskId,
    purpose: "formal",
    assist: false,
    target: "room",
    instruction: "",
    media: { id: "image", file: "p.jpg", width: 1024, height: 512, bytes: 256, mime: "image/jpeg" },
  };
  const ring: Ring = { id: "ring", closed: true, pairs: us.map((u, i) => corner(i, u)) };
  const at = "2026-12-12T01:00:00Z";
  const first: Receipt = {
    recordId: "r-" + id,
    receivedAt: at,
    consent: { version: "v1", at },
    revision: {
      assignmentId: id,
      id: "v-" + id,
      parentId: null,
      actual: "specified",
      outcome: "complete",
      createdAt: at,
      note: "",
      program: "1",
      interaction: INTERACTION,
      ring,
      previews: [],
      effort: { rule: CLOCK, sessions: [] },
    },
  };
  return {
    manifest: {
      participantId: person,
      projectId: "project",
      batchId: taskId,
      packageId: "pack-" + id,
      format: "panotask",
      version: 1,
      requires: ["single-room"],
      notice: { version: "v1", text: "test" },
      tasks: [task],
    },
    task,
    receipts: [first],
    selected: first,
    status: "received",
  };
}

export function spaceRows(
  person: string,
  kind: "doorway" | "candidate",
  us: number[],
  from?: number,
) {
  const a = row(person, [0.51, 0.64, 0.75, 0.89], "left"),
    b = row(person, us, "right");
  a.task.space = { kind, groupId: "s", label: "left", key: "A", anchor: { u: 0.6, v: 0.5 } };
  b.task.space = { kind, groupId: "s", label: "right", key: "B", anchor: { u: 0.2, v: 0.5 } };
  a.manifest.tasks.push(b.task);
  a.manifest.requires.push("spaces-1");
  b.manifest = a.manifest;
  if (kind === "doorway")
    a.selected!.revision.ring.closure = { groupId: "s", from: "p3", to: "p0", evidence: "visible" };
  if (from !== undefined)
    b.selected!.revision.ring.closure = {
      groupId: "s",
      from: "p" + from,
      to: "p" + ((from + 1) % us.length),
      evidence: "visible",
    };
  return [a, b];
}
