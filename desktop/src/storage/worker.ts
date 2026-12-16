import { basename, join } from "node:path";
import { existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { FORMAT, type Work, type Manifest, type RecentWork } from "../contracts.ts";
import { createWork, reopen, resultFor } from "../core/work.ts";
import { limits, readPackage, readJson, matchesMedia, atomicWrite } from "../media/index.ts";
import { validateManifest, validateWork } from "../validation/index.ts";
import { DatabaseSync } from "node:sqlite";
import { Store } from "./store.ts";
import { taskMedia } from "../contracts.ts";
import { displayImage } from "../media/depth.ts";

function workKey(projectId: string, packageId: string) {
  return "work-" + projectId + "-" + packageId;
}

function checkMedia(manifest: Manifest, images: Map<string, Buffer>) {
  const files = new Map(taskMedia(manifest).map((m) => [m.file, m]));
  const blobs = new Map<string, Buffer>();
  if (files.size !== images.size) throw Error("素材数量与清单不符 / Image count mismatch");
  for (const [name, m] of files) {
    const bytes = images.get(name);
    if (!bytes || bytes.length !== m.bytes) throw Error("任务包素材缺失 / Missing image");
    if (!matchesMedia(m, bytes))
      throw Error("素材格式、方向或尺寸不符 / Incorrect image type, orientation or dimensions");
    blobs.set(m.id, bytes);
  }
  return blobs;
}
function sameSource(a: Manifest, b: Manifest) {
  if (!isDeepStrictEqual(a, b))
    throw Error("同号任务包内容冲突，原进度未修改 / Package conflict. Your work is unchanged.");
}

function writeJson(path: string, value: unknown) {
  const bytes = JSON.stringify(value);
  if (Buffer.byteLength(bytes) > limits.jsonBytes)
    throw Error("导出超出文件大小限制 / Export exceeds size limit");
  atomicWrite(path, bytes);
}

export class WorkFile {
  private store: Store<Work>;
  private constructor(store: Store<Work>) {
    this.store = store;
  }
  get state() {
    return this.store.state;
  }
  get path() {
    return this.store.path;
  }

  static import(home: string, path: string, recoveryPath?: string) {
    const { manifest: raw, images } = readPackage(path);
    const manifest = validateManifest(raw);
    mkdirSync(home, { recursive: true });
    const key = workKey(manifest.projectId, manifest.packageId);
    const main = join(home, key + ".panowork");
    const hasPrimary = existsSync(main);
    if (hasPrimary) {
      let old: WorkFile;
      try {
        old = this.load(main);
      } catch (err) {
        if (!recoveryPath) throw err;
        throw Error(
          "无法打开本机工作文件。请点「切换目录」选择空目录，再从副本恢复。 / " +
            "Cannot open the local work file. Use Change folder to select an empty folder, then restore the backup.",
          { cause: err },
        );
      }
      try {
        sameSource(manifest, old.state.manifest);
        const unique = new Map(taskMedia(manifest).map((m) => [m.id, m.file]));
        if (
          images.size !== unique.size ||
          [...unique].some(([id, file]) => {
            const bytes = images.get(file);
            return !bytes || !old.store.image(id).equals(bytes);
          })
        )
          throw Error("同号任务包的图片冲突 / Package image conflict");
      } catch (err) {
        old.close();
        throw err;
      }
      if (!recoveryPath) return old.resume();
      old.close();
    }
    let work = createWork(manifest);
    if (recoveryPath) {
      const value = readJson(recoveryPath) as { format?: string; version?: number; work?: unknown };
      if (value?.format !== "panobackup" || value.version !== FORMAT)
        throw Error("恢复文件版本不兼容 / Unsupported backup version");
      work = validateWork(value.work);
      sameSource(manifest, work.manifest);
    }
    const blobs = checkMedia(manifest, images);
    // A first restore must also be found by reopening the original package.
    const out =
      recoveryPath && hasPrimary ? join(home, key + "-copy-" + randomUUID() + ".panowork") : main;
    const temp = join(home, randomUUID() + ".import");
    const staged = Store.create(temp, "work", reopen(work), blobs);
    staged.close();
    try {
      if (existsSync(out)) throw Error("工作文件已存在，请重新打开 / Work file already exists");
      renameSync(temp, out);
    } catch (err) {
      unlinkSync(temp);
      throw err;
    }
    return this.open(out);
  }
  static open(path: string) {
    return this.load(path).resume();
  }
  // Checking a package or restoring a separate copy must not retire the primary preview.
  private static load(path: string) {
    const store = Store.open<Work>(path, "work");
    try {
      const work = validateWork(store.state);
      const sizes = store.sizes();
      if (taskMedia(work.manifest).some((m) => sizes.get(m.id) !== m.bytes))
        throw Error("本机素材缺失 / Missing local media");
      return new WorkFile(store);
    } catch (err) {
      store.close();
      throw err;
    }
  }
  private resume() {
    try {
      const clean = reopen(this.state);
      if (clean !== this.state) this.commit(clean);
      return this;
    } catch (err) {
      this.close();
      throw err;
    }
  }
  static list(home: string): RecentWork[] {
    if (!existsSync(home)) return [];
    return readdirSync(home)
      .filter((name) => /^work-[a-zA-Z0-9_-]+\.panowork$/.test(name))
      .map((file) => {
        try {
          return { file, ...workSummary(join(home, file)) };
        } catch (err) {
          return {
            file,
            recovery: false,
            modified: 0,
            person: "",
            packageId: "",
            done: 0,
            count: 0,
            error: String(err),
          };
        }
      })
      .sort((a, b) => b.modified - a.modified);
  }
  image(id: string) {
    if (!this.state.consent) return;
    const m = taskMedia(this.state.manifest).find((m) => m.id === id);
    if (m) return displayImage(m, this.store.image(id));
  }
  commit(work: Work) {
    this.store.commit(work);
  }
  backup(path: string, value: Work = this.state) {
    sameSource(this.state.manifest, value.manifest);
    writeJson(path, { format: "panobackup", version: FORMAT, work: validateWork(value) });
  }
  export(path: string) {
    writeJson(path, resultFor(this.state));
  }
  close() {
    this.store.close();
  }
}

function workSummary(path: string) {
  const db = new DatabaseSync(path, { readOnly: true, allowExtension: false });
  try {
    db.exec("PRAGMA trusted_schema=OFF;");
    const row = db
      .prepare(
        "SELECT json_extract(data,'$.manifest.participantId') person, " +
          "json_extract(data,'$.manifest.projectId') projectId, " +
          "json_extract(data,'$.manifest.packageId') packageId, " +
          "json_array_length(data,'$.manifest.tasks') count, " +
          "(SELECT count(*) FROM json_each(data,'$.items') WHERE json_array_length(value,'$.revisions')>0) done " +
          "FROM workspace WHERE kind='work'",
      )
      .get();
    if (!row) throw Error("不能识别工作文件 / Invalid workspace");
    const packageId = String(row.packageId);
    return {
      packageId,
      recovery: basename(path).startsWith(workKey(String(row.projectId), packageId) + "-copy-"),
      person: String(row.person),
      count: Number(row.count),
      done: Number(row.done),
      modified: statSync(path).mtimeMs,
    };
  } finally {
    db.close();
  }
}
