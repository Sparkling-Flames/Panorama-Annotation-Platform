import { isDeepStrictEqual } from "node:util";
import type { Asset } from "../contracts.ts";
import { check, shape, text } from "../validation/fields.ts";
import { referenceRing, type GroundTruth, type Project } from "./model.ts";
import { validateRing } from "../geometry/validation.ts";

type Entry = Pick<Asset, "name" | "width" | "height"> & GroundTruth;

export function checkGT(value: unknown, path: string) {
  const { source, corners } = shape<GroundTruth>(value, "source corners", path);
  check(text(source), path + ".source");
  check(Array.isArray(corners) && corners.length >= 3 && corners.length <= 512, path + ".corners");
  for (const [i, pair] of corners.entries()) {
    check(
      Array.isArray(pair) &&
        pair.length === 4 &&
        pair.every((n) => Number.isFinite(n) && n >= 0 && n < 1) &&
        pair[1] < pair[3],
      path + ".corners[" + i + "]",
    );
  }
  const problem = validateRing(referenceRing({ source, corners }))[0];
  if (problem) check(false, path, problem.zh + " / " + problem.en);
}

// Match only at import. Later additions with the same filename cannot move an existing GT.
export function matchGT(project: Project, data: unknown) {
  check(Array.isArray(data) && data.length > 0, "GT");
  const byName = Map.groupBy(project.assets, (asset) => asset.name);
  const groundTruth = { ...project.groundTruth };
  let added = 0;
  for (const [i, item] of data.entries()) {
    const path = "GT[" + i + "]";
    const { name, width, height, ...gt } = shape<Entry>(
      item,
      "name width height source corners",
      path,
    );
    const matches = byName.get(name);
    check(matches?.length === 1, path, "素材不存在或重名 / Missing or ambiguous filename");
    const asset = matches[0];
    check(asset.width === width && asset.height === height, path, "图片尺寸不符 / Size mismatch");
    checkGT(gt, path);
    if (Object.hasOwn(groundTruth, asset.id)) {
      check(isDeepStrictEqual(groundTruth[asset.id], gt), path, "已有不同 GT / Conflicting GT");
      continue;
    }
    groundTruth[asset.id] = gt;
    added++;
  }
  return { groundTruth, added };
}
