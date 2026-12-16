import { randomUUID } from "node:crypto";
import { constants, copyFileSync, existsSync, mkdtempSync, rmSync, unlinkSync } from "node:fs";
import { basename, join, resolve as absolute } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type {
  Asset,
  FeedbackPlan,
  ImportReport,
  IssuePlan,
  Job,
  Manifest,
  Media,
  Receipt,
} from "../contracts.ts";
import {
  atomicWrite,
  limits,
  matchesMedia,
  readImage,
  readJson,
  readPackage,
  writePackage,
} from "../media/index.ts";
import { exportData, feedback, issue, progressCSV, receive, resolve } from "../project/index.ts";
import { checkDecisions, decide, exportFinal, exportReviews } from "../project/decisions.ts";
import { checkGT, matchGT } from "../project/groundTruth.ts";
import { DOOR_AXIS } from "../spaces.ts";
import { qualityExport } from "../quality/scan.ts";
import { isReplay } from "../project/method.ts";
import type { Project, ReviewPlan } from "../project/model.ts";
import { checkLinks } from "../project/receive.ts";
import { checkSelectedRooms, rows } from "../project/rows.ts";
import { check, id, shape, text, timestamp } from "../validation/fields.ts";
import { validateManifest, validateResult, validateRevision } from "../validation/index.ts";
import { checkDepth, checkMediaFields, mediaFile } from "../validation/manifest.ts";
import { taskMedia } from "../contracts.ts";
import { displayImage, readDepth } from "../media/depth.ts";
import { Store } from "./store.ts";

function message(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

// Check the whole relational snapshot before exposing it to a window. Do not rewrite
// missing records or turn an unreadable backup into a new empty project.
function validateSnapshot(store: Store<Project>) {
  const p = shape<Project>(
    store.state,
    "id name assets packages received reported disabled choices reviews groundTruth",
    "project",
  );
  check(id(p.id) && text(p.name), "project.id");
  check(
    Array.isArray(p.assets) &&
      Array.isArray(p.packages) &&
      Array.isArray(p.received) &&
      Array.isArray(p.disabled) &&
      Array.isArray(p.choices),
    "project",
  );
  const sizes = store.sizes();
  const assets = new Map<string, Media>();
  for (const asset of p.assets) {
    shape(asset, "id file width height bytes mime name depth", "asset");
    const { name, depth, ...media } = asset;
    if (depth !== undefined) {
      checkDepth(depth, media, "asset.depth");
      check(!assets.has(depth.id) && sizes.get(depth.id) === depth.bytes, "asset.depth.id");
      assets.set(depth.id, depth);
    }
    checkMediaFields(media, "asset");
    check(!assets.has(media.id) && text(name), "asset.id");
    check(media.width * media.height <= limits.pixels, "asset.width");
    check(
      sizes.get(media.id) === media.bytes && media.bytes <= limits.imageBytes,
      "asset.bytes",
      "项目图片缺失或不完整 / Missing or incomplete image",
    );
    assets.set(media.id, media);
  }
  check(sizes.size === assets.size, "media");
  const gt = p.groundTruth;
  if (gt !== undefined) {
    check(gt && typeof gt === "object" && !Array.isArray(gt), "GT");
    for (const [assetId, item] of Object.entries(gt)) {
      check(assets.has(assetId), "GT.assetId");
      checkGT(item, "GT." + assetId);
    }
  }
  const packages = new Set<string>();
  const jobs = new Map<string, { task: Job; manifest: Manifest }>();
  const targets = new Map<string, Omit<Job, "id">>();
  const groups = new Map<string, { ids: string[]; shared: boolean }>();
  for (const manifest of p.packages) {
    validateManifest(manifest);
    check(manifest.projectId === p.id && !packages.has(manifest.packageId), "packageId");
    packages.add(manifest.packageId);
    const first = manifest.tasks[0];
    if (first.space && !first.source) {
      const group = {
        ids: manifest.tasks.map((t) => t.taskId),
        shared: manifest.requires.includes(DOOR_AXIS),
      };
      const prior = groups.get(first.space.groupId);
      check(!prior || isDeepStrictEqual(prior, group), "space.groupId");
      groups.set(first.space.groupId, group);
    }
    for (const task of manifest.tasks) {
      check(
        !jobs.has(task.id) &&
          isDeepStrictEqual(assets.get(task.media.id), task.media) &&
          (!task.depth || isDeepStrictEqual(assets.get(task.depth.id), task.depth)),
        "task.media",
      );
      const { id: assignmentId, ...definition } = task;
      const previous = targets.get(task.taskId);
      check(!previous || isDeepStrictEqual(previous, definition), "task.taskId");
      targets.set(task.taskId, definition);
      jobs.set(assignmentId, { task, manifest });
    }
  }
  check(p.reported && typeof p.reported === "object" && !Array.isArray(p.reported), "reported");
  for (const [assignment, state] of Object.entries(p.reported)) {
    check(
      jobs.has(assignment) && ["final", "revising", "pending", "draft", "skipped"].includes(state),
      "reported",
    );
  }
  check(
    p.disabled.every((assignment) => jobs.has(assignment)),
    "disabled",
  );

  const records = new Map<string, Receipt>();
  for (const receipt of p.received) {
    shape(receipt, "recordId receivedAt consent revision feedbackOpenedAt", "receipt");
    const job = jobs.get(receipt.revision?.assignmentId);
    check(job && id(receipt.recordId) && !records.has(receipt.recordId), "receipt.id");
    check(
      timestamp(receipt.receivedAt) &&
        (receipt.feedbackOpenedAt === undefined ||
          (job.task.source && timestamp(receipt.feedbackOpenedAt))),
      "receipt.time",
    );
    shape(receipt.consent, "version at", "receipt.consent");
    check(
      receipt.consent.version === job.manifest.notice.version && timestamp(receipt.consent.at),
      "receipt.consent",
    );
    validateRevision(receipt.revision, job.task, job.manifest.tasks);
    records.set(receipt.recordId, receipt);
  }
  checkLinks(p.received);
  for (const { task, manifest } of jobs.values()) {
    const src = task.source;
    if (!src) continue;
    const original = jobs.get(src.assignmentId);
    const record = records.get(src.recordId);
    check(
      original &&
        record &&
        original.manifest.participantId === manifest.participantId &&
        original.task.media.id === task.media.id &&
        original.task.assist === task.assist &&
        original.task.level === task.level &&
        isDeepStrictEqual(original.task.depth, task.depth) &&
        isDeepStrictEqual(original.task.space, task.space) &&
        record.revision.id === src.revisionId &&
        record.revision.assignmentId === src.assignmentId &&
        isDeepStrictEqual(src.ring, record.revision.ring),
      "task.source",
    );
  }
  checkDecisions(p);
  for (const c of p.choices) {
    shape(c, "assignmentId recordId reason at knownRecordIds", "choice");
    const belongs = (recordId: string) =>
      records.get(recordId)?.revision.assignmentId === c.assignmentId;
    check(
      jobs.has(c.assignmentId) && belongs(c.recordId) && timestamp(c.at) && text(c.reason),
      "choice",
    );
    check(
      c.knownRecordIds === undefined ||
        (Array.isArray(c.knownRecordIds) &&
          c.knownRecordIds.includes(c.recordId) &&
          c.knownRecordIds.every(belongs)),
      "choice.knownRecordIds",
    );
  }
  checkSelectedRooms(rows(p));
}

export class ProjectFile {
  private store: Store<Project>;
  // A reopened project verifies image bytes on first use. The store is held exclusively
  // and blobs are append-only, so other participants sharing a photo need no extra decode.
  private verified = new Set<string>();

  private constructor(store: Store<Project>) {
    this.store = store;
  }
  get state() {
    return this.store.state;
  }
  get path() {
    return this.store.path;
  }

  static create(path: string, name: string): ProjectFile {
    check(text(name), "name", "请填写项目名称 / Enter a project name");
    const project: Project = {
      id: randomUUID(),
      name: name.trim(),
      assets: [],
      packages: [],
      received: [],
      reported: {},
      disabled: [],
      choices: [],
    };
    return new ProjectFile(Store.create(absolute(path), "project", project));
  }

  static open(path: string): ProjectFile {
    const store = Store.open<Project>(absolute(path), "project");
    try {
      validateSnapshot(store);
      return new ProjectFile(store);
    } catch (err) {
      store.close();
      throw err;
    }
  }

  close() {
    this.store.close();
  }

  snapshot(path: string) {
    this.verifyMedia();
    this.store.snapshot(path);
  }

  // Before rotating a backup, validate any immutable blobs not yet read this session.
  verifyMedia() {
    for (const asset of this.state.assets) {
      if (!this.verified.has(asset.id)) this.bytes(asset);
      if (asset.depth && !this.verified.has(asset.depth.id)) this.bytes(asset.depth);
    }
  }

  private bytes(media: Media) {
    const bytes = this.store.image(media.id);
    if (!this.verified.has(media.id)) {
      check(
        matchesMedia(media, bytes),
        "asset",
        "图片与项目记录不符 / Image does not match the project",
      );
      this.verified.add(media.id);
    }
    return bytes;
  }

  image(id: string) {
    const asset = this.state.assets.find((a) => a.id === id);
    if (asset) return { bytes: this.bytes(asset), mime: asset.mime };
    const depth = this.state.assets.find((a) => a.depth?.id === id)?.depth;
    if (depth) return displayImage(depth, this.bytes(depth));
  }

  addImages(paths: string[], paired = false) {
    const added: Asset[] = [];
    const errors: string[] = [];
    for (const path of paths) {
      const name = basename(path);
      try {
        const { width, height, mime, bytes } = readImage(path, paired);
        const id = randomUUID();
        const asset: Asset = {
          id,
          name,
          width,
          height,
          mime,
          file: mediaFile(id, mime),
          bytes: bytes.length,
        };
        const blobs = new Map<string, Buffer>([[id, bytes]]);
        if (paired) {
          const depth = readDepth(path, asset);
          asset.depth = depth.media;
          blobs.set(depth.media.id, depth.bytes);
        }
        this.store.commit({ ...this.state, assets: [...this.state.assets, asset] }, blobs);
        this.verified.add(id);
        added.push(asset);
      } catch (err) {
        errors.push(name + " · " + message(err));
      }
    }
    return { added, errors };
  }

  addGT(path: string) {
    const { groundTruth, added } = matchGT(this.state, readJson(path));
    if (added) this.store.commit({ ...this.state, groundTruth });
    return added;
  }

  private stage(manifest: Manifest, path: string) {
    validateManifest(manifest);
    const files = new Map(taskMedia(manifest).map((m) => [m.file, m]));
    const total = Array.from(files.values()).reduce((sum, m) => sum + m.bytes, 0);
    if (files.size > limits.images || total > limits.packageBytes) {
      throw new Error(
        "任务包过大，请拆分发放 / Package exceeds 512 MiB or 1000 images. Split the batch.",
      );
    }
    const images = new Map<string, Buffer>();
    for (const [file, media] of files) images.set(file, this.bytes(media));
    writePackage(path, manifest, images);
    const copy = readPackage(path);
    check(
      isDeepStrictEqual(copy.manifest, manifest) &&
        copy.images.size === images.size &&
        [...images].every(([file, bytes]) => copy.images.get(file)?.equals(bytes)),
      "package",
      "写入的任务包不完整 / Package verification failed",
    );
  }

  private publish(packs: Manifest[], directory: string, register: boolean): string[] {
    // Resends and feedback packages both inherit the original notice.
    if (packs.some(isReplay))
      throw new Error("历史回放仅供本机复核，不能发放 / Local replay packages cannot be issued");
    const root = absolute(directory);
    const stage = mkdtempSync(join(root, ".panotask-"));
    const published: string[] = [];
    try {
      for (const pack of packs) {
        const temp = join(stage, "pack.tmp");
        this.stage(pack, temp);
        const stem = pack.participantId + "-" + pack.packageId.slice(0, 8);
        let path = join(root, stem + ".panotask");
        for (let i = 2; existsSync(path); i++) path = join(root, stem + " (" + i + ").panotask");
        copyFileSync(temp, path, constants.COPYFILE_EXCL);
        published.push(path);
        unlinkSync(temp);
      }
      if (register)
        this.store.commit({ ...this.state, packages: [...this.state.packages, ...packs] });
      return published;
    } catch (err) {
      for (const path of published) rmSync(path, { force: true });
      throw err;
    } finally {
      rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  issue(plan: IssuePlan, directory: string) {
    return this.publish(issue(this.state, plan), directory, true);
  }

  resend(packageId: string, directory: string) {
    const pack = this.state.packages.find((m) => m.packageId === packageId);
    check(pack, "packageId", "找不到发放记录 / Unknown package");
    return this.publish([pack], directory, false)[0];
  }

  feedback(plan: FeedbackPlan, directory: string) {
    return this.publish([feedback(this.state, plan)], directory, true)[0];
  }

  receive(paths: string[]): ImportReport[] {
    return paths.map((path) => {
      const file = basename(path);
      try {
        const raw = readJson(path) as { packageId?: unknown } | null;
        const manifest = this.state.packages.find((m) => m.packageId === raw?.packageId);
        check(manifest, "packageId", "当前项目没有发放此包 / Unknown package in this project");
        const { project, ...report } = receive(this.state, validateResult(raw, manifest));
        if (!isDeepStrictEqual(project, this.state)) this.store.commit(project);
        return { file, ...report };
      } catch (err) {
        return {
          file,
          added: 0,
          duplicates: 0,
          conflicts: 0,
          conflictIds: [],
          error: message(err),
        };
      }
    });
  }

  disable(assignmentId: string, disabled: boolean) {
    const manifest = this.state.packages.find((m) => m.tasks.some((t) => t.id === assignmentId));
    check(typeof disabled === "boolean" && manifest, "assignmentId");
    const ids = new Set(this.state.disabled);
    if (ids.has(assignmentId) === disabled) return;
    if (disabled) ids.add(assignmentId);
    else ids.delete(assignmentId);
    const next = { ...this.state, disabled: [...ids] };
    if (!disabled) checkSelectedRooms(rows(next), manifest.packageId);
    this.store.commit(next);
  }

  resolve(assignmentId: string, recordId: string, reason: string) {
    this.store.commit(resolve(this.state, assignmentId, recordId, reason));
  }

  saveReview(request: ReviewPlan) {
    const review = decide(this.state, request);
    this.store.commit({ ...this.state, reviews: [...(this.state.reviews ?? []), review] });
    return review.id;
  }

  export(path: string, kind: "csv" | "json" | "reviews" | "quality" | "final", id?: string) {
    check(
      absolute(path).toLowerCase() !== this.path.toLowerCase() && !/\.panoproj$/i.test(path),
      "path",
      "不能覆盖项目文件 / Cannot overwrite a project",
    );
    if (kind === "reviews") return atomicWrite(path, JSON.stringify(exportReviews(this.state)));
    if (kind === "final") return atomicWrite(path, JSON.stringify(exportFinal(this.state, id)));
    if (kind === "quality") return atomicWrite(path, JSON.stringify(qualityExport(this.state)));
    check(kind === "json" || kind === "csv", "kind");
    const data =
      kind === "json" ? JSON.stringify(exportData(this.state, id)) : progressCSV(this.state, id);
    atomicWrite(path, data);
  }
}
