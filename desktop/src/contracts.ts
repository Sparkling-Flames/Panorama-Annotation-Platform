import pkg from "../package.json" with { type: "json" };
import type { Drawing, FitHistory, Ring, UV } from "./model.ts";

// The bundler inlines only the version. Node tools read it from the same manifest.
declare const __APP_VERSION__: string;
export const RELEASE = typeof __APP_VERSION__ === "undefined" ? pkg.version : __APP_VERSION__;
export const FORMAT = 1;
export const INTERACTION = "paired-1";
export const CLOCK = "active-15s-1";
export const MiB = 1024 * 1024;
export const limits = {
  imageBytes: 64 * MiB,
  pixels: 8192 * 4096,
  packageBytes: 512 * MiB,
  images: 1000,
  manifestBytes: 16 * MiB,
  jsonBytes: 128 * MiB,
} as const;

export type Media = {
  id: string;
  file: string;
  mime: "image/jpeg" | "image/png";
  width: number;
  height: number;
  bytes: number;
};
export type Depth = Media & { photo: string; encoding: "s2d3d-ray512" };
export type Policy = {
  purpose: "trial" | "formal";
  assist: boolean;
  target: string;
  instruction: string;
};
type Source = {
  assignmentId: string;
  revisionId: string;
  recordId: string;
  ring: Ring;
  feedback: string;
};
export type Space = {
  kind: "doorway" | "candidate";
  groupId: string;
  key: string;
  label: string;
  anchor: UV;
};
export type SpacePlan = {
  kind: Space["kind"];
  targets: Pick<Space, "label" | "anchor">[];
};
export type Job = Policy & {
  depth?: Depth;
  level?: true;
  space?: Space;
  id: string;
  taskId: string;
  media: Media;
  source?: Source;
};
type Identity = {
  projectId: string;
  batchId: string;
  packageId: string;
  participantId: string;
};
export type Manifest = Identity & {
  format: "panotask";
  version: 1;
  requires: string[];
  notice: { version: string; text: string };
  tasks: Job[];
};
export type Consent = { version: string; at: string };
export type Effort = {
  rule: typeof CLOCK;
  sessions: { activeMs: number; interrupted: boolean; anomaly: boolean }[];
};
export type Submission = {
  actual: "specified" | "other" | "unclear" | "unsuitable";
  actualSpaceKey?: string;
  outcome: "complete" | "partial" | "unable";
  note: string;
};
export const OOS_REASONS = ["curved", "levels", "open", "evidence", "other"] as const;
export type SpecialReport =
  | { kind: "oos"; reason: (typeof OOS_REASONS)[number] }
  | { kind: "doorway" };
export type ReportInput = { report: SpecialReport; note: string };
export type Revision = Submission &
  FitHistory & {
    report?: SpecialReport;
    id: string;
    assignmentId: string;
    parentId: string | null;
    sourceRevisionId?: string;
    createdAt: string;
    program: string;
    interaction: string;
    ring: Ring;
    effort: Effort;
  };
export type Draft = Submission & {
  id: string;
  parentId: string | null;
  drawing: Drawing;
  effort: Effort;
};
export type ResponseItem = {
  space?: Space;
  policy?: Policy & { level?: true; depthId?: string };
  source?: Pick<Source, "assignmentId" | "revisionId" | "recordId">;
  assignmentId: string;
  taskId: string;
  assetId: string;
  feedbackOpenedAt?: string;
  state: "pending" | "skipped" | "draft" | "final" | "revising";
  revisions: Revision[];
};
export type Result = Identity & {
  format: "panoresult";
  version: 1;
  exportedAt: string;
  consent: Consent;
  items: ResponseItem[];
};
export type WorkItem = {
  revisions: Revision[];
  draft: Draft | null;
  skipped: boolean;
  feedbackOpenedAt?: string;
};
export type RecentWork = {
  file: string;
  packageId: string;
  person: string;
  done: number;
  count: number;
  modified: number;
  recovery: boolean;
  error?: string;
};
export type Work = {
  manifest: Manifest;
  consent: Consent | null;
  selected: string;
  items: Record<string, WorkItem>;
};
export type Asset = Media & { name: string; depth?: Depth };
export function taskMedia(manifest: Manifest): Media[] {
  return manifest.tasks.flatMap((t) => (t.depth ? [t.media, t.depth] : [t.media]));
}
export type IssuePlan = Policy & {
  withDepth?: true;
  level?: true;
  spaces?: SpacePlan;
  allocations: { participantId: string; assetIds: string[] }[];
  notice: string;
};
export type ImportReport = {
  file: string;
  added: number;
  duplicates: number;
  conflicts: number;
  conflictIds: string[];
  error?: string;
};

export type Receipt = {
  recordId: string;
  receivedAt: string;
  consent: Consent;
  revision: Revision;
  feedbackOpenedAt?: string;
};
export type Row = {
  manifest: Manifest;
  task: Job;
  receipts: Receipt[];
  selected?: Receipt;
  reported?: ResponseItem["state"];
  feedbackOpenedAt?: string;
  status: "pending" | "reported" | "received" | "conflict" | "disabled";
  reason?: string;
};
export type FeedbackPlan = { recordId: string; feedback: string };
