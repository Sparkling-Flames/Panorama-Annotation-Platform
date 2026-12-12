import type { Policy, ResponseItem, Space, Submission } from "../contracts.ts";
import type { Issue } from "../geometry/index.ts";
import type { Pair, Ring } from "../model.ts";
import type { Row } from "../project/rows.ts";

export type Exposure = "independent" | "repeat" | "unknown";
export type Filter = {
  exposure?: Exposure;
  reason?: string;
  assist?: "all" | "unseen" | "shown" | "accepted";
  assignmentIds?: string[];
  // Keys are immutable record IDs, values are task IDs in the same group,
  // or the explicit decisions "unclear" / "unsuitable".
  targets?: Record<string, string>;
};

type Candidate = {
  participantId: string;
  assignmentId: string;
  packageId: string;
  batchId: string;
  taskId: string;
  exposure: Exposure;
  priorAssignmentIds: string[];
  status: Row["status"];
  selectedRecordId?: string;
  recordIds: string[];
  reported?: ResponseItem["state"];
  feedbackOpenedAt?: string;
  recordId?: string;
  revisionId?: string;
  actual?: Submission["actual"];
  actualSpaceKey?: string;
  outcome?: Submission["outcome"];
  expertTarget?: string;
  reason: string;
};
export type Exclusion = Candidate & { code: string };
export type Input = Candidate & {
  recordId: string;
  revisionId: string;
  interaction: string;
  program: string;
  shown: boolean;
  accepted: boolean;
  ring: Ring;
};

export type Member = {
  participantId: string;
  recordId: string;
  revisionId: string;
  index: number; // zero-based index in the original ring
  pair: Pair;
  u: number; // shared horizontal midpoint, for matching and aggregation only
  ambiguous: boolean;
  ties: ("alignment" | "merge")[];
};
export type Corner = {
  id: string;
  members: Member[];
  selected: boolean;
  ambiguous: boolean;
  anchorRecordId: string;
  anchorTie: boolean;
  pair?: Pair;
};
export type Wall = {
  a: string;
  b: string;
  aSupport: string[];
  bSupport: string[];
  both: string[];
  direct: string[];
  virtual: string[];
  people: {
    participantId: string;
    kind: "direct" | "virtual" | "intervening" | "only-a" | "only-b" | "neither";
    ambiguous: boolean;
  }[];
};

export type Adjustment = { recordId: string; pairId: string; to: string | null };
export type Comparison = {
  source: "algorithm" | "adjusted";
  projectId: string;
  assetId: string;
  taskId: string;
  policy: Policy;
  space?: Space;
  filter: Filter;
  algorithm: {
    version: string;
    skipDegrees: number;
    minimumPeople: number;
    supportFraction: number;
  };
  N: number;
  inputs: Input[];
  excluded: Exclusion[];
  groups: Corner[];
  order: string[];
  ring?: Ring;
  issues: Issue[];
  walls: Wall[];
  adjustments?: Adjustment[];
};
