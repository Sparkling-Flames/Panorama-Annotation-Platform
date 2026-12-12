import { randomUUID } from "node:crypto";
import {
  closeSync,
  fstatSync,
  fsyncSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { limits, MiB } from "../contracts.ts";

export { limits };

export function checkSize(size: number, limit: number): void {
  if (size > limit) {
    throw new Error(`文件超过上限 / File size limit exceeded (${limit / MiB} MiB)`);
  }
}

// Bound allocation using the opened file, even if its name is replaced or it grows while reading.
export function readBounded(path: string, limit: number): Buffer {
  const fd = openSync(path, "r");
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error("请打开普通文件 / Choose a regular file");
    checkSize(stat.size, limit);
    const bytes = Buffer.allocUnsafe(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const read = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!read) break;
      offset += read;
    }
    if (offset !== stat.size || fstatSync(fd).size !== stat.size) {
      throw new Error("读取时文件发生变化，请重试 / File changed during read. Please retry");
    }
    return bytes;
  } finally {
    closeSync(fd);
  }
}

export function decodeJson(bytes: Buffer): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Error("JSON 文件损坏或不是 UTF-8 / Corrupt JSON or invalid UTF-8");
  }
}

export function readJson(path: string): unknown {
  return decodeJson(readBounded(path, limits.jsonBytes));
}

// Never truncate the destination. A failed write, flush, reopen or rename leaves the original intact.
export function atomicWrite(path: string, bytes: string | Buffer): void {
  const dir = dirname(path);
  const temp = join(dir, `.${randomUUID()}.tmp`);
  const size = Buffer.byteLength(bytes);
  const disk = statfsSync(dir);
  if (disk.bavail * disk.bsize < size) {
    throw new Error("可用磁盘空间不足 / Not enough free disk space");
  }
  const fd = openSync(temp, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    const check = openSync(temp, "r");
    try {
      if (fstatSync(check).size !== size || (size > 0 && readSync(check, Buffer.alloc(1)) !== 1)) {
        throw new Error("临时文件写入不完整 / Incomplete write");
      }
    } finally {
      closeSync(check);
    }
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}
