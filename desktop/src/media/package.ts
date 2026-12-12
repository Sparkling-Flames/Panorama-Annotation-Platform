import { crc32, inflateRawSync } from "node:zlib";
import { zipSync } from "fflate";
import { atomicWrite, checkSize, decodeJson, limits, readBounded } from "./files.ts";

const manifestName = "manifest.json";
const mediaName =
  /^media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png)$/;

function checkName(name: string): void {
  if (!mediaName.test(name)) throw new Error("任务包条目路径不合法 / Invalid package entry name");
}

function checkCount(images: number): void {
  if (images < 1 || images > limits.images) {
    throw new Error(`任务包应含 1–${limits.images} 张图片 / Expected 1–${limits.images} images`);
  }
}

function valid(condition: boolean): asserts condition {
  if (!condition) throw new Error("任务包损坏 / Corrupt task package");
}

export function writePackage(path: string, manifest: unknown, images: Map<string, Buffer>): void {
  checkCount(images.size);
  const json = Buffer.from(JSON.stringify(manifest));
  checkSize(json.length, limits.manifestBytes);
  // The official writer stores compressed images as-is. Account for both copies of each ZIP name.
  const files: Record<string, Buffer> = { [manifestName]: json };
  let bytes = 22 + 76 + 2 * manifestName.length + json.length;
  for (const [name, image] of images) {
    checkName(name);
    checkSize(image.length, limits.imageBytes);
    valid(image.length > 0);
    bytes += 76 + 2 * name.length + image.length;
    files[name] = image;
  }
  checkSize(bytes, limits.packageBytes);
  // Fixed metadata makes resending the same package independent of the system clock.
  const archive = zipSync(files, { level: 0, mtime: new Date(2000, 0, 1) });
  valid(archive.length === bytes);
  atomicWrite(path, Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength));
}

function unpack(method: number, packed: Buffer, size: number): Buffer {
  if (method === 0) return packed;
  if (method !== 8 || size > packed.length * 200) {
    throw new Error(
      "任务包压缩方式不支持或压缩比超过 200 倍 / Unsupported compression or expansion over 200×",
    );
  }
  try {
    return inflateRawSync(packed, { maxOutputLength: size });
  } catch {
    throw new Error("任务包压缩数据损坏 / Corrupt compressed entry");
  }
}

/**
 * Narrow ZIP profile. Read central records before constructing a map: convenience ZIP
 * APIs can overwrite duplicates, ignore link attributes, or trust oversized lengths.
 * No entry name is ever passed to the filesystem.
 */
export function readPackage(path: string): { manifest: unknown; images: Map<string, Buffer> } {
  const data = readBounded(path, limits.packageBytes);
  const end = data.length - 22;
  const u16 = (i: number) => data.readUInt16LE(i);
  const u32 = (i: number) => data.readUInt32LE(i);
  valid(end >= 0 && u32(end) === 0x06054b50 && u32(end + 4) === 0 && u16(end + 20) === 0);
  const count = u16(end + 10);
  checkCount(count - 1);
  const central = u32(end + 16);
  valid(u16(end + 8) === count && central + u32(end + 12) === end);

  let local = 0;
  let cursor = central;
  let expanded = 0;
  const entries = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    // Require one-to-one, contiguous local/central entries. No extras, descriptors,
    // comments, alternate names, encryption, spanned disks, or hidden payloads.
    valid(cursor + 46 <= end && u32(cursor) === 0x02014b50);
    valid(local + 30 <= central && u32(local) === 0x04034b50 && u32(cursor + 42) === local);
    const nameLength = u16(cursor + 28);
    const next = cursor + 46 + nameLength;
    const start = local + 30 + nameLength;
    const packed = u32(cursor + 20);
    const size = u32(cursor + 24);
    valid(next <= end && start + packed <= central && size > 0);
    valid(u32(cursor + 30) === 0 && u16(cursor + 34) === 0 && u16(local + 28) === 0);
    valid((u16(cursor + 8) & ~0x806) === 0 && u16(cursor + 6) <= 20);
    valid(data.subarray(cursor + 6, cursor + 30).equals(data.subarray(local + 4, local + 28)));
    const attrs = u32(cursor + 38);
    const kind = (attrs >>> 16) & 0xf000;
    if ((kind !== 0 && kind !== 0x8000) || (attrs & 0x418) !== 0) {
      throw new Error("任务包不能包含链接或目录 / Links or directories are not allowed");
    }
    const nameBytes = data.subarray(cursor + 46, next);
    valid(nameBytes.equals(data.subarray(local + 30, start)));
    const name = nameBytes.toString("latin1");
    if (name !== manifestName) checkName(name);
    if (entries.has(name)) throw new Error("任务包包含重复条目 / Duplicate package entry");
    checkSize(size, name === manifestName ? limits.manifestBytes : limits.imageBytes);
    expanded += size;
    checkSize(expanded, limits.packageBytes);

    const bytes = unpack(u16(cursor + 10), data.subarray(start, start + packed), size);
    valid(bytes.length === size && crc32(bytes) === u32(cursor + 16));
    entries.set(name, bytes);
    cursor = next;
    local = start + packed;
  }
  const json = entries.get(manifestName);
  valid(cursor === end && local === central && json !== undefined);
  entries.delete(manifestName);
  return { manifest: decodeJson(json), images: entries };
}
