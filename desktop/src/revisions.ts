import type { Receipt, Revision } from "./contracts.ts";

// A package may arrive out of order or contain several branches. Only a
// unique tip can carry the assignment's progress or represent a doorway side.
export function uniqueTip<T extends Receipt | Revision>(items: T[]): T | undefined {
  const revision = (item: Receipt | Revision) => ("revision" in item ? item.revision : item);
  const parents = new Set(items.map((item) => revision(item).parentId));
  const leaves = items.filter((item) => !parents.has(revision(item).id));
  return leaves.length === 1 ? leaves[0] : undefined;
}
