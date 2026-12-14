import { orthogonal } from "../../src/geometry/level.ts";
export { ceiling as level } from "../../src/geometry/level.ts";
export { lens } from "../../src/editor/lens.ts";

export function canLevel(result, adopted) {
  return !!(adopted && result?.ok && orthogonal(result.ring, result.angle));
}
