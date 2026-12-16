import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { ProjectFile } from "./project.ts";

// A restored project keeps its logical ID for incoming work, but is a separate file.
function directory(project: ProjectFile, root: string) {
  const { dev, ino, birthtimeNs } = statSync(project.path, { bigint: true });
  return join(root, `${project.state.id}-${dev}-${ino || birthtimeNs}`);
}

function versions(dir: string) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && /^Pano-\d{13}-[a-f0-9-]{36}\.panosnapshot$/.test(e.name))
    .map((e) => e.name)
    .sort()
    .reverse();
}

export function snapshot(project: ProjectFile, root: string) {
  const dir = directory(project, root);
  mkdirSync(dir, { recursive: true });
  const old = versions(dir);
  const temp = join(dir, randomUUID() + ".tmp");
  try {
    project.snapshot(temp);
    ProjectFile.open(temp).close();
    renameSync(temp, join(dir, `Pano-${Date.now()}-${randomUUID()}.panosnapshot`));
  } finally {
    rmSync(temp, { force: true });
  }
  for (const file of old.slice(4)) rmSync(join(dir, file));
}

export function storage(project: ProjectFile, root: string) {
  const p = project.state;
  const dir = directory(project, root);
  const snapshots = versions(dir).map((file) => {
    const stat = statSync(join(dir, file));
    return { file, bytes: stat.size, modified: stat.mtimeMs };
  });
  return {
    snapshots,
    folder: dir,
    total: statSync(project.path).size,
    images: p.assets.reduce((sum, a) => sum + a.bytes + (a.depth?.bytes ?? 0), 0),
    responses: Buffer.byteLength(JSON.stringify(p.received)),
    history: Buffer.byteLength(
      JSON.stringify([p.packages, p.reviews, p.choices, p.reported, p.disabled]),
    ),
  };
}
export type Usage = ReturnType<typeof storage>;

export function restoreCopy(source: string | ProjectFile, dest: string) {
  if (typeof source === "string") copyFileSync(source, dest, constants.COPYFILE_EXCL);
  else closeSync(openSync(dest, "wx"));
  try {
    if (typeof source !== "string") source.snapshot(dest);
    const copy = ProjectFile.open(dest);
    try {
      copy.verifyMedia();
    } finally {
      copy.close();
    }
  } catch (error) {
    rmSync(dest, { force: true });
    throw error;
  }
  return { restored: dest };
}

export function restoreVersion(project: ProjectFile, root: string, file: string, dest: string) {
  const dir = directory(project, root);
  if (!versions(dir).includes(file)) throw Error("备份不可用 / Backup unavailable");
  return restoreCopy(join(dir, file), dest);
}
