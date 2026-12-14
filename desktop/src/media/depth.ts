import { randomUUID } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { PNG } from "pngjs";
import type { Depth, Media } from "../contracts.ts";
import { checkDepth, mediaFile } from "../validation/manifest.ts";
import { depthFormat, readImage } from "./images.ts";

export function readDepth(path: string, photo: Media) {
  const name = basename(path);
  if (
    basename(dirname(path)) !== "rgb" ||
    !/^camera_[0-9a-f]{32}_.+_frame_equirectangular_domain_rgb\.png$/.test(name)
  )
    throw Error("请选择 Stanford 2D-3D-S 的 pano/rgb 全景 / Select a Stanford pano/rgb image");
  const file = join(dirname(path), "..", "depth", name.replace(/_rgb\.png$/, "_depth.png"));
  const { width, height, bytes } = readImage(file, true);
  if (!depthFormat(bytes)) throw Error("需要 16 位灰度深度 PNG / Expected 16-bit grayscale depth");
  const id = randomUUID();
  const media: Depth = {
    id,
    width,
    height,
    bytes: bytes.length,
    mime: "image/png",
    file: mediaFile(id, "image/png"),
    photo: photo.id,
    encoding: "s2d3d-ray512",
  };
  checkDepth(media, photo, "depth");
  return { media, bytes };
}

// Browsers downconvert 16-bit greyscale. Preserve both bytes on the image-only channel.
export function displayImage(m: Media, bytes: Buffer) {
  if (!("encoding" in m)) return { bytes, mime: m.mime };
  if (!depthFormat(bytes) || bytes.readUInt32BE(16) !== 4096 || bytes.readUInt32BE(20) !== 2048)
    throw Error("Invalid depth");
  const d = PNG.sync.read(bytes, { skipRescale: true });
  const out = new PNG({ width: m.width, height: m.height });
  for (let i = 0; i < out.data.length; i += 4) {
    const raw = d.data[i];
    out.data[i] = raw & 255;
    out.data[i + 1] = raw >> 8;
    out.data[i + 2] = 0;
    out.data[i + 3] = 255;
  }
  return { bytes: PNG.sync.write(out, { deflateLevel: 1 }), mime: m.mime };
}
