import type { Adjustment, Comparison, Filter, Wall } from "../consensus/types.ts";
import type { Asset, Manifest, Receipt, ResponseItem } from "../contracts.ts";
import type { Preview, Ring } from "../model.ts";

export type GroundTruth = {
  source: string;
  corners: [topU: number, topV: number, bottomU: number, bottomV: number][];
};

// Geometry adapter only. The imported source and coordinates stay outside the response model.
export function referenceRing(gt: GroundTruth): Ring {
  const point = (id: string, u: number, v: number) => ({
    id,
    u,
    v,
    original: { u, v },
    source: "manual" as const,
  });
  return {
    id: "gt",
    closed: true,
    pairs: gt.corners.map(([u, v, x, y], i) => ({
      id: "p" + i,
      top: point("t" + i, u, v),
      bottom: point("b" + i, x, y),
    })),
  };
}

export type Project = {
  id: string;
  name: string;
  assets: Asset[];
  groundTruth?: Record<string, GroundTruth>;
  packages: Manifest[];
  received: Receipt[];
  reviews?: Decision[];
  reported: Record<string, ResponseItem["state"]>;
  disabled: string[];
  choices: {
    assignmentId: string;
    recordId: string;
    reason: string;
    at: string;
    knownRecordIds?: string[];
  }[];
};

export type ReviewPlan = {
  taskId: string;
  filter: Filter;
  adjustments: Adjustment[];
  inspected: [string, string][];
  reviewer: string;
  reason: string;
  basis?: string;
  finalize?: boolean;
  restored?: { recordId: string; pairId: string };
  reference?: Ring;
  previews?: Preview[];
};

export type Decision = {
  id: string;
  at: string;
  program: string;
  frame: ReturnType<typeof frameAtSave>;
  algorithm: Comparison;
  adjusted?: Comparison;
  inspected: Wall[];
  expert: Pick<
    ReviewPlan,
    "reviewer" | "reason" | "basis" | "reference" | "restored" | "previews"
  > & {
    state: "open" | "reference" | "final";
  };
};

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
