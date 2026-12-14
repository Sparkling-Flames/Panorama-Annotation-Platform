import { crc32, inflateSync } from "node:zlib";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import type { Media } from "../contracts.ts";
import { checkSize, limits, readBounded } from "./files.ts";

type ImageInfo = Pick<Media, "width" | "height" | "mime"> & { bytes: Buffer };

const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");
const corrupt = "图片损坏或编码不支持 / Corrupt image or unsupported encoding";
class ImageError extends Error {}

function valid(condition: boolean): asserts condition {
  if (!condition) throw new ImageError(corrupt);
}

// Only read the orientation of the primary image. Never follow offsets to GPS data or thumbnails.
function exifOrientation(tiff: Buffer): number {
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.length);
  const little = view.getUint16(0) === 0x4949;
  valid((little || view.getUint16(0) === 0x4d4d) && view.getUint16(2, little) === 42);
  const ifd = view.getUint32(4, little);
  if (!ifd) return 1;
  const end = ifd + 2 + 12 * view.getUint16(ifd, little);
  valid(ifd >= 8 && end <= tiff.length);
  for (let at = ifd + 2; at < end; at += 12) {
    if (view.getUint16(at, little) !== 0x0112) continue;
    valid(view.getUint16(at + 2, little) === 3 && view.getUint32(at + 4, little) === 1);
    const orientation = view.getUint16(at + 8, little);
    if (orientation < 1 || orientation > 8) {
      throw new ImageError("图片方向标记无效 / Invalid image orientation");
    }
    return orientation;
  }
  return 1;
}

function dimensions(width: number, height: number, orientation: number) {
  valid(width > 0 && height > 0);
  if (width * height > limits.pixels) {
    throw new ImageError("全景图不能超过 8192×4096 像素 / Maximum size is 8192×4096 pixels");
  }
  if (orientation >= 5) [width, height] = [height, width];
  if (width !== height * 2) {
    throw new ImageError("请使用宽高比为 2:1 的全景图 / Choose a 2:1 panorama");
  }
  return { width, height };
}

// Transform orientation once, without another JPEG generation. Normal images keep original scan data.
function orient(
  source: { width: number; height: number; data: Buffer },
  orientation: number,
  bytes: Buffer,
  mime: ImageInfo["mime"],
): ImageInfo {
  const { width, height } = dimensions(source.width, source.height, orientation);
  if (orientation === 1) return { bytes, mime, width, height };
  const out = new PNG({ width, height });
  const swap = orientation >= 5;
  const flipX = [2, 3, 6, 7].includes(orientation);
  const flipY = [3, 4, 7, 8].includes(orientation);
  let src = 0;
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      let u = swap ? y : x;
      let v = swap ? x : y;
      if (flipX) u = width - 1 - u;
      if (flipY) v = height - 1 - v;
      out.data.writeUInt32LE(source.data.readUInt32LE(src), 4 * (v * width + u));
      src += 4;
    }
  }
  return { width, height, bytes: PNG.sync.write(out), mime: "image/png" };
}

function inspectJpeg(input: Buffer): ImageInfo {
  let orientation = 1;
  let width = 0;
  let height = 0;
  let pos = 2;
  let scan = false;
  let sawScan = false;
  let copied = 0;
  const parts: Buffer[] = [];
  // APP segments may also occur between scans of a progressive JPEG.
  while (pos < input.length) {
    if (scan) pos = input.indexOf(0xff, pos);
    valid(input[pos] === 0xff);
    const start = pos;
    while (input[pos] === 0xff) pos++;
    const marker = input[pos++];
    if (scan && (marker === 0 || (marker >= 0xd0 && marker <= 0xd7))) continue;
    if (marker === 0xd9) {
      valid(pos === input.length && sawScan);
      dimensions(width, height, orientation);
      parts.push(input.subarray(copied));
      const bytes = parts.length === 1 ? input : Buffer.concat(parts);
      const pixels = jpeg.decode(bytes, {
        tolerantDecoding: false,
        maxResolutionInMP: limits.pixels / 1e6,
        maxMemoryUsageInMB: 928,
      });
      return orient(pixels, orientation, bytes, "image/jpeg");
    }
    scan = marker === 0xda;
    if (scan) sawScan = true;
    const length = input.readUInt16BE(pos);
    const end = pos + length;
    valid(length >= 2 && end <= input.length);
    if (marker >= 0xc0 && marker <= 0xc2) {
      valid(width === 0 && length >= 8);
      height = input.readUInt16BE(pos + 3);
      width = input.readUInt16BE(pos + 5);
    }
    if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) {
      const app = input.subarray(pos + 2, end);
      if (marker === 0xe1 && app.toString("latin1", 0, 6) === "Exif\0\0") {
        orientation = exifOrientation(app.subarray(6));
      }
      // Keep only standard color transform information and thumbnail-free JFIF.
      const jfif =
        marker === 0xe0 && app.length === 14 && app.toString("latin1", 0, 5) === "JFIF\0";
      const adobe =
        marker === 0xee && app.length === 12 && app.toString("latin1", 0, 5) === "Adobe";
      if (!jfif && !adobe) {
        if (start > copied) parts.push(input.subarray(copied, start));
        copied = end;
      }
    }
    pos = end;
  }
  throw new ImageError(corrupt);
}

function inspectPng(input: Buffer, aligned = false): ImageInfo {
  let orientation = 1;
  let pos = 8;
  const chunks: Buffer[] = [pngSignature];
  const pixels: Buffer[] = [];
  let palette = false;
  while (pos + 12 <= input.length) {
    const size = input.readUInt32BE(pos);
    const type = input.toString("latin1", pos + 4, pos + 8);
    const end = pos + size + 12;
    valid(end <= input.length && (type === "IHDR") === (pos === 8));
    valid(crc32(input.subarray(pos + 4, end - 4)) === input.readUInt32BE(end - 4));
    const content = input.subarray(pos + 8, end - 4);
    if (type === "IHDR") valid(size === 13);
    if (type === "PLTE") {
      valid(!palette && size <= 768 && size % 3 === 0);
      palette = true;
    }
    if (type === "eXIf") {
      orientation = exifOrientation(content);
      if (aligned) valid(orientation === 1);
    }
    if (type === "IDAT") pixels.push(content);
    // Strip comments, location, time, profiles and camera data before sharing.
    if (["IHDR", "IDAT", "PLTE", "tRNS", "gAMA", "sRGB", "cHRM", "IEND"].includes(type)) {
      valid(chunks.length < 65536);
      chunks.push(input.subarray(pos, end));
    } else {
      valid(/^[a-z]/.test(type) && type !== "acTL");
    }
    pos = end;
    if (type === "IEND") {
      valid(pos === input.length && !size && pixels.length > 0);
      const width = input.readUInt32BE(16);
      const height = input.readUInt32BE(20);
      dimensions(width, height, orientation);
      // pngjs bounds its standard decoder but uses an unbounded inflate for Adam7.
      if (input[28] === 1) {
        inflateSync(Buffer.concat(pixels), { maxOutputLength: width * height * 8 + 14 * height });
      }
      const bytes = Buffer.concat(chunks);
      return orient(PNG.sync.read(bytes, { checkCRC: false }), orientation, bytes, "image/png");
    }
  }
  throw new ImageError(corrupt);
}

export function inspectImage(input: Buffer, aligned = false): ImageInfo {
  checkSize(input.length, limits.imageBytes);
  let image: ImageInfo;
  try {
    if (input[0] === 0xff && input[1] === 0xd8) image = inspectJpeg(input);
    else if (input.subarray(0, 8).equals(pngSignature)) image = inspectPng(input, aligned);
    else throw new ImageError("只支持 JPEG、PNG 全景图 / Choose a JPEG or PNG panorama");
  } catch (err) {
    if (err instanceof ImageError) throw err;
    throw new ImageError(corrupt);
  }
  checkSize(image.bytes.length, limits.imageBytes);
  return image;
}

export function matchesMedia(media: Media, bytes: Buffer) {
  const { width, height, mime } = media;
  if ("encoding" in media && !depthFormat(bytes)) return false;
  const image = inspectImage(bytes);
  return (
    image.width === width &&
    image.height === height &&
    image.mime === mime &&
    image.bytes.equals(bytes)
  );
}

export function depthFormat(bytes: Buffer) {
  return (
    bytes.subarray(0, 8).equals(pngSignature) &&
    bytes[24] === 16 &&
    bytes[25] === 0 &&
    bytes[28] === 0
  );
}
export function readImage(path: string, aligned = false): ImageInfo {
  return inspectImage(readBounded(path, limits.imageBytes), aligned);
}
