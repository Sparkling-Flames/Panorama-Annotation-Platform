export {
  wrap,
  delta,
  project,
  unproject,
  hasEdge,
  isVirtual,
  protectedPair,
  updateBaselines,
  type Point3,
} from "./projection.ts";
export { validateRing, type Issue } from "./validation.ts";
export { fit, suggest } from "./fit.ts";
export { imageShift, largestShift } from "./displacement.ts";
export const ENGINE_VERSION = "manhattan-2";
