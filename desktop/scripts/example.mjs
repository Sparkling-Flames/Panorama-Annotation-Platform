import { mkdirSync, copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { resolve, join, basename } from "node:path";
import { ProjectFile } from "../src/storage/project.ts";
import { RELEASE } from "../src/contracts.ts";
import { archivePortable } from "./distribution.mjs";
import { scenes } from "./scenes.mjs";

// This optional exercise uses the same import and issuing path as the project application.
function generate(dir) {
  mkdirSync(dir, { recursive: true });
  const project = ProjectFile.create(join(dir, "Example.panoproj"), "体验项目 · Sample");
  const files = ["Example.panoproj", "README.txt"];
  try {
    const images = [scenes.room.image, scenes.oblique.image, scenes.alcove.image];
    const { added, errors } = project.addImages(images);
    if (errors.length || added.length !== images.length)
      throw Error(errors.join("\n") || "Image unavailable");
    const assetIds = added.map((a) => a.id);
    for (const assist of [true, false]) {
      const [issued] = project.issue(
        {
          purpose: "trial",
          assist,
          target: "相机所在的房间 / Main room",
          instruction:
            "依次点墙角上端和下端。留意斜墙和短墙，遮挡处可在定稿时备注。 / Mark each top and bottom in order. Keep angled walls and short returns. Note any inferred corners.",
          notice:
            "本包仅供本机练习。定稿后导出结果，在项目端打开 Example.panoproj，导入自己的 .panoresult。无需发给任何人。 / Local practice only. Open Example.panoproj and import your own result file. Do not send it anywhere.",
          allocations: [{ participantId: assist ? "DEMO-A" : "DEMO-M", assetIds }],
        },
        dir,
      );
      files.push(basename(issued));
    }
    copyFileSync("help/example.txt", join(dir, "README.txt"));
  } finally {
    project.close();
  }
  return files;
}

const zip = process.argv.includes("--zip");
const output = resolve(
  process.argv.slice(2).find((arg) => arg !== "--zip") ||
    (zip ? "dist/release" : "dist/release/Example"),
);
if (zip) {
  mkdirSync(output, { recursive: true });
  const stage = mkdtempSync(join(output, ".pano-example-"));
  try {
    const files = generate(join(stage, "Example"));
    const dest = join(output, "PanoExample-" + RELEASE + ".zip");
    archivePortable(stage, "Example", files, dest);
    console.log("Packed", dest);
  } finally {
    rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
  }
} else generate(output);
