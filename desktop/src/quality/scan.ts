import { RELEASE, type Row } from "../contracts.ts";
import { algorithm } from "../consensus/index.ts";
import type { Project } from "../project/model.ts";
import { rows } from "../project/rows.ts";
import { assessImageSteps, summarizePeople, type QualityGroup } from "./report.ts";

type Scan = {
  images: Row[][];
  done: number;
  groups: QualityGroup[];
  current?: ReturnType<typeof assessImageSteps>;
};
// Each project edit creates a fresh snapshot. A scan never survives that change.
const scans = new WeakMap<Project, Scan>();

// Yield the file worker between batches so it can serve image and save requests.
export function qualityStep(project: Project) {
  let scan = scans.get(project);
  if (!scan) {
    const images = [...Map.groupBy(rows(project), (r) => r.task.media.id).values()];
    scan = { images, done: 0, groups: [] };
    scans.set(project, scan);
  }
  const total = scan.images.length;
  const start = performance.now();
  while (scan.done < total) {
    scan.current ??= assessImageSteps(scan.images[scan.done], project.reviews);
    const step = scan.current.next();
    if (step.done) {
      scan.groups.push(...step.value);
      scan.current = undefined;
      scan.done++;
    }
    if (performance.now() - start > 120) break;
  }
  return { done: scan.done, total, groups: scan.done === total ? scan.groups : undefined };
}

export function qualityExport(project: Project) {
  const scan = scans.get(project);
  if (!scan || scan.done < scan.images.length)
    throw Error("请先完成本项目的质量复核计算 / Finish computing quality review first");
  const names = new Map(project.assets.map((a) => [a.id, a.name]));
  return {
    format: "pano-quality-1",
    projectId: project.id,
    program: RELEASE,
    exportedAt: new Date().toISOString(),
    algorithm,
    reference: "leave-one-out-independent-first-submissions",
    metric: "floor-area-iou",
    unit: "one-person-per-target",
    groups: scan.groups.map((g) => ({
      ...g,
      image: names.get(g.assetId),
      eligible: g.people.length,
      comparable: g.people.filter((p) => p.iou !== undefined).length,
    })),
    participants: summarizePeople(scan.groups),
  };
}
