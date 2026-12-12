import { strict as assert } from "node:assert";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { crc32 } from "node:zlib";
import {
  atomicWrite,
  inspectImage,
  readImage,
  readJson,
  readPackage,
  writePackage,
} from "./index.ts";
import { zipSync } from "fflate";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";

function folder(t: TestContext) {
  const dir = mkdtempSync(join(import.meta.dirname, ".media-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Red top half, blue bottom half. A clockwise quarter turn puts red on the right.
function raster(width: number, height: number) {
  const img = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) {
    img.data[i * 4 + (i < (width * height) / 2 ? 0 : 2)] = 255;
    img.data[i * 4 + 3] = 255;
  }
  return img;
}

function withExif(jpg: Buffer, orientation: number) {
  const exif = Buffer.from(
    "45786966000049492a0008000000010012010300010000000000000000000000",
    "hex",
  );
  exif.writeUInt16LE(orientation, 24);
  const header = Buffer.from([255, 225, 0, exif.length + 2]);
  return Buffer.concat([jpg.subarray(0, 2), header, exif, jpg.subarray(2)]);
}

test("EX2 detects actual JPEG and PNG data and removes personal metadata without re-encoding JPEG", (t) => {
  const dir = folder(t);
  const base = jpeg.encode(raster(32, 16)).data;
  const src = Buffer.concat([
    base.subarray(0, 2),
    Buffer.from("\xff\xfe\0\x08SECRET", "latin1"),
    base.subarray(2),
  ]);
  const file = join(dir, "同名.png");
  writeFileSync(file, src);
  const result = readImage(file);
  assert.equal(result.mime, "image/jpeg");
  assert.equal(result.width, 32);
  assert.equal(result.height, 16);
  assert.equal(result.bytes.includes("SECRET"), false);
  assert.deepEqual(jpeg.decode(result.bytes).data, jpeg.decode(base).data);
  assert.deepEqual(readFileSync(file), src);
  const png = PNG.sync.write(raster(4, 2));
  const inspected = inspectImage(png);
  assert.equal(inspected.mime, "image/png");
  assert.deepEqual(PNG.sync.read(inspected.bytes).data, raster(4, 2).data);
});

test("EX2 resolves EXIF orientation before validating aspect ratio and does not rotate twice", () => {
  const raw = jpeg.encode(raster(16, 32), 95).data;
  assert.throws(() => inspectImage(raw), /2:1/);
  const normalized = inspectImage(withExif(raw, 6));
  assert.deepEqual([normalized.width, normalized.height, normalized.mime], [32, 16, "image/png"]);
  const decoded = PNG.sync.read(normalized.bytes);
  assert.ok(decoded.data[2] > 230 && decoded.data[31 * 4] > 230);
  assert.deepEqual(inspectImage(normalized.bytes).bytes, normalized.bytes);
  assert.throws(() => inspectImage(withExif(raw, 10)), /方向|orientation/i);
});

test("EX2 strips notes immediately after the final JPEG scan and normalizes mirrored PNGs", () => {
  const jpg = jpeg.encode(raster(32, 16)).data;
  const comment = Buffer.from("\xff\xfe\0\x08SECRET", "latin1");
  const annotated = Buffer.concat([jpg.subarray(0, -2), comment, jpg.subarray(-2)]);
  assert.deepEqual(inspectImage(annotated).bytes, jpg);

  // PNG eXIf is a TIFF payload without the JPEG APP1 prefix. 4 is a vertical flip.
  const png = PNG.sync.write(raster(32, 16));
  const tiff = Buffer.from("4d4d002a00000008000101120003000000010004000000000000", "hex");
  const chunk = Buffer.alloc(tiff.length + 12);
  chunk.writeUInt32BE(tiff.length);
  chunk.write("eXIf", 4);
  tiff.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  const mirrored = Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
  const flat = inspectImage(mirrored);
  assert.equal(flat.bytes.includes("eXIf"), false);
  const decoded = PNG.sync.read(flat.bytes);
  assert.deepEqual([...decoded.data.subarray(0, 4)], [0, 0, 255, 255]);
  assert.deepEqual([...decoded.data.subarray(-4)], [255, 0, 0, 255]);
});

test("EX2 rejects forged, truncated, damaged, oversized or non-panoramic images", () => {
  assert.throws(() => inspectImage(Buffer.from("JPEG")), /JPEG|PNG/);
  const jpegData = jpeg.encode(raster(16, 8)).data;
  assert.throws(() => inspectImage(jpegData.subarray(0, -10)), /损坏|corrupt/i);
  const png = PNG.sync.write(raster(16, 8));
  assert.throws(() => inspectImage(png.subarray(0, -12)), /损坏|corrupt/i);
  const bad = Buffer.from(png);
  bad[bad.indexOf("IDAT") + 4] ^= 1;
  assert.throws(() => inspectImage(bad), /损坏|corrupt/i);
  png.writeUInt32BE(16384, 16);
  png.writeUInt32BE(8192, 20);
  png.writeUInt32BE(crc32(png.subarray(12, 29)), 29);
  assert.throws(() => inspectImage(png), /8192|像素|pixel/);
  assert.throws(() => inspectImage(PNG.sync.write(raster(8, 8))), /2:1/);
});

const path1 = "media/88bb3358-e259-431d-bd06-50b2e7236d97.png";
const path2 = "media/aca841f8-ca51-4cd3-8d60-7816eb8fa257.png";
const header = "manifest.json";
const info = { participant: "陈", file: path1 };
const jpgPath = "media/d07d9fb4-6773-4ff2-a9a1-659141dae1a9.jpg";

function validEntries() {
  return {
    [header]: Buffer.from(JSON.stringify(info)),
    [path1]: PNG.sync.write(raster(32, 16)),
  };
}

test("EX3 package preserves JSON, JPEG and PNG bytes after renaming, with no extraction", (t) => {
  const dir = folder(t);
  const start = join(dir, "甲.panotask");
  const end = join(dir, "重命名.panotask");
  const images = new Map([
    [path1, validEntries()[path1]],
    [jpgPath, jpeg.encode(raster(16, 8)).data],
  ]);
  writePackage(start, info, images);
  renameSync(start, end);
  assert.deepEqual(readPackage(end), { manifest: info, images });
  assert.deepEqual(readdirSync(dir), ["重命名.panotask"]);
  assert.throws(() => writePackage(end, info, new Map([["../wrong.png", images.get(path1)!]])));
  assert.deepEqual(readPackage(end), { manifest: info, images });
});

test("EX4 rejects traversal, links, unexpected files and compressed data exceeding allowed expansion", (t) => {
  const file = join(folder(t), "不可信.panotask");
  for (const name of [
    "../base.png",
    "media\\x.png",
    "C:/temp.png",
    "/abs.jpg",
    "index.js",
    "media/a.exe",
  ]) {
    writeFileSync(file, zipSync({ ...validEntries(), [name]: Buffer.from("extra") }));
    assert.throws(() => readPackage(file), /路径|条目|entry|name/i);
  }
  writeFileSync(
    file,
    zipSync({ ...validEntries(), [path2]: [Buffer.from("a.jpg"), { os: 3, attrs: 0xa1ff0000 }] }),
  );
  assert.throws(() => readPackage(file), /链接|link/i);
  writeFileSync(file, zipSync({ ...validEntries(), [path2]: Buffer.alloc(2 * 1024 * 1024) }));
  assert.throws(() => readPackage(file), /压缩|expansion/i);
});

test("EX4 rejects duplicate file names even when the ZIP directory appears consistent", (t) => {
  const file = join(folder(t), "重复.panotask");
  const archive = Buffer.from(zipSync({ ...validEntries(), [path2]: validEntries()[path1] }));
  archive.write(path1, archive.indexOf(path2));
  archive.write(path1, archive.lastIndexOf(path2));
  writeFileSync(file, archive);
  assert.throws(() => readPackage(file), /重复|duplicate/i);
});

test("EX4 rejects disagreement between central directory and local entries, invalid lengths and damaged media", (t) => {
  const file = join(folder(t), "损坏.panotask");
  const archive = Buffer.from(zipSync(validEntries(), { level: 0 }));
  const differentName = Buffer.from(archive);
  differentName.write(path2, differentName.indexOf(path1));
  const differentSize = Buffer.from(archive);
  differentSize.writeUInt32LE(1, 22);
  const damaged = Buffer.from(archive);
  damaged[damaged.indexOf(path1) + path1.length + 6] ^= 1;
  const badUtf8 = zipSync({ ...validEntries(), [header]: Buffer.from([34, 0xfd, 34]) });
  for (const bytes of [archive.subarray(0, -1), differentName, differentSize, damaged, badUtf8]) {
    writeFileSync(file, bytes);
    assert.throws(() => readPackage(file), /损坏|corrupt|UTF-8/i);
  }
});

test("WR3 writes UTF-8 atomically, preserving previous files and clearing temporary data on failure", (t) => {
  const dir = folder(t);
  const file = join(dir, "作答.panoresult");
  atomicWrite(file, JSON.stringify({ count: 1 }));
  atomicWrite(file, Buffer.from(JSON.stringify(info)));
  assert.deepEqual(readJson(file), info);
  const inaccessible = join(dir, "重名文件夹");
  mkdirSync(inaccessible);
  assert.throws(() => atomicWrite(inaccessible, "cannot replace directory"));
  assert.deepEqual(readJson(file), info);
  assert.deepEqual(readdirSync(dir).sort(), ["作答.panoresult", "重名文件夹"].sort());
});

test("EX4 rejects invalid UTF-8 and oversized files before parsing", (t) => {
  const file = join(folder(t), "input");
  writeFileSync(file, Buffer.from([34, 0xc1, 34]));
  assert.throws(() => readJson(file), /UTF-8/i);
  truncateSync(file, 128 * 1024 * 1024 + 1);
  assert.throws(() => readJson(file), /128 MiB/);
  assert.throws(() => readImage(file), /64 MiB/);
});
