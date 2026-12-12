export type Lang = "zh" | "en";
export type UV = { u: number; v: number };
export type Endpoint = UV & {
  id: string;
  original: UV;
  source: "click" | "manual" | "assist";
};
// gapAfter and baseline belong to the edge to the next pair, in ring order.
export type Pair = {
  id: string;
  top: Endpoint;
  bottom: Endpoint;
  locked?: boolean;
  gapAfter?: boolean;
  baseline?: number;
};
export type Ring = { id: string; closed: boolean; pairs: Pair[] };
export type FitOptions = { edges?: string[]; axis?: string };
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
export type Drawing = {
  ring: Ring;
  past: Snapshot[];
  future: Snapshot[];
  sequence: number;
  previews: Preview[];
};
