// Local lab only. Read an explicitly supplied replay project without writing to it.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { build } from "esbuild";
const dir = dirname(fileURLToPath(import.meta.url));
const [project, rgbPath] = process.argv.slice(2);
if (!project)
  throw Error("Supply a local replay .panoproj and optionally a Stanford panoramic RGB file.");
const db = new DatabaseSync(project, { readOnly: true });
const p = JSON.parse(
  db.prepare("SELECT data FROM workspace WHERE kind='project'").get()?.data ?? "null",
);
if (!p) throw Error("No project workspace");
const scenes = ["7y3sRwLe3Va-21.jpg", "UwV83HsGsw3-09.jpg", "B6ByNegPMKs-40.jpg"].map((name) => {
  const asset = p.assets.find((a) => a.name === name);
  const job = p.packages.find(
    (m) =>
      m.participantId === "W002" && m.batchId === "manual" && m.tasks[0].media.id === asset?.id,
  )?.tasks[0];
  const rev = p.received.find(
    (r) => r.revision.assignmentId === job?.id && !r.revision.parentId,
  )?.revision;
  if (!rev?.ring.closed) throw Error("Missing manual replay " + name);
  const { data } = db.prepare("SELECT data FROM media WHERE id=?").get(asset.id);
  return {
    name,
    photo: "data:" + asset.mime + ";base64," + Buffer.from(data).toString("base64"),
    ring: rev.ring,
  };
});
db.close();

if (rgbPath) {
  // Stanford 2D-3D-S panoramic domain only. Sample identical source pixels for both layers.
  const name = basename(rgbPath);
  if (!name.endsWith("_frame_equirectangular_domain_rgb.png"))
    throw Error("Expected Stanford panorama");
  const depthPath = join(dirname(rgbPath), "..", "depth", name.replace("_rgb.png", "_depth.png"));
  const rgb = PNG.sync.read(readFileSync(rgbPath));
  const d = PNG.sync.read(readFileSync(depthPath), { skipRescale: true });
  if (
    d.depth !== 16 ||
    d.colorType !== 0 ||
    d.width !== rgb.width ||
    d.height !== rgb.height ||
    d.width !== 4096 ||
    d.height !== 2048
  )
    throw Error("Unsupported or unmatched pair");
  const image = new PNG({ width: 1024, height: 512 });
  const raw = Buffer.alloc(image.width * image.height * 2);
  for (let i = 0; i < raw.length / 2; i++) {
    const j = ((Math.floor(i / 1024) * 4 + 2) * 4096 + (i % 1024) * 4 + 2) * 4;
    image.data.set(rgb.data.subarray(j, j + 4), 4 * i);
    raw.writeUInt16LE(d.data[j], 2 * i);
  }
  scenes.push({
    name,
    photo: "data:image/png;base64," + PNG.sync.write(image).toString("base64"),
    depth: raw.toString("base64"),
  });
}
const result = await build({
  entryPoints: [join(dir, "client.mjs")],
  bundle: true,
  minify: true,
  write: false,
  platform: "browser",
});
const html = readFileSync(join(dir, "index.html"), "utf8")
  .replace("/*DATA*/", () => JSON.stringify(scenes).replaceAll("<", "\\u003c"))
  .replace("/*CODE*/", () => result.outputFiles[0].text);
const out = join(dir, "../../dist/preview/view-lab");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "index.html"), html);
console.log(
  out,
  scenes.map((s) => s.name),
);
