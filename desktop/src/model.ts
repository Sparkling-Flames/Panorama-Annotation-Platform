export type Lang = "zh" | "en";
export type UV = { u: number; v: number };
export type Endpoint = UV & {
  id: string;
  original: UV;
  manual?: UV; // Last hand edit before fitting, when different from the first observation.
  source: "click" | "manual" | "assist" | "consensus";
};
// gapAfter and baseline belong to the edge to the next pair, in ring order.
export type Pair = {
  id: string;
  top: Endpoint;
  bottom: Endpoint;
  stroke?: true; // Drawn top-to-bottom at one longitude, even if later refined.
  locked?: boolean;
  gapAfter?: boolean;
  baseline?: number;
};
export const CLOSURE_EVIDENCE = ["visible", "inferred"] as const;
export type Closure = {
  groupId: string;
  from: string;
  to: string;
  evidence: (typeof CLOSURE_EVIDENCE)[number];
};
export type Ring = { id: string; closed: boolean; pairs: Pair[]; closure?: Closure };
export type FitOptions = {
  level?: {from:string;height:number};
  edges?: string[];
  axis?: string;
  peer?: { revisionId: string; angle: number };
  // Absent only in historical previews with no motion limit.
  method?: "gentle" | "range" | "right" | "straighten";
  keep?: string;
};
export type Snapshot = { ring: Ring; assistId?: string };
export type PreviewAction =
  "shown" | "accepted" | "dismissed" | "invalidated" | "interrupted" | "undone" | "redone";
export type Preview = {
  id: string;
  input: Ring;
  output: Ring;
  options: FitOptions;
  sequence: number;
  angle: number;
  engine: string;
  actions: PreviewAction[];
};
export type FitHistory = {
  depthViewed?: true;
  previews: Preview[];
  blockedFits?: number; // Missing in legacy records and when assistance is disabled.
};
export type Drawing = FitHistory & {
  ring: Ring;
  past: Snapshot[];
  future: Snapshot[];
  sequence: number;
};
