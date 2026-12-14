import { mkdirSync, copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { resolve, join, basename } from "node:path";
import { ProjectFile } from "../src/storage/project.ts";
import { RELEASE } from "../src/contracts.ts";
import { archivePortable } from "./distribution.mjs";
import { multiSpace, scenes } from "./scenes.mjs";

const name = multiSpace ? "Spaces" : "Example";
const filename = name + ".panoproj";

// This optional exercise uses the same import and issuing path as the project application.
function generate(dir) {
  mkdirSync(dir, { recursive: true });
  const project = ProjectFile.create(
    join(dir, filename),
    multiSpace ? "多空间练习 · Spaces" : "体验项目 · Sample",
  );
  const files = [filename, "README.txt"];
  function add(...images) {
    const { added, errors } = project.addImages(images);
    if (errors.length || added.length !== images.length)
      throw Error(errors.join("\n") || "Image unavailable");
    return added.map((a) => a.id);
  }
  function issue(participantId, assetIds, policy) {
    const [issued] = project.issue(
      {
        ...policy,
        purpose: "trial",
        notice: `仅供本机练习。请在项目端打开 ${filename}，导入自己导出的结果文件。无需发给任何人。 / Local practice only. Open ${filename} in PanoProject and import your own result file. Keep it on this computer.`,
        allocations: [{ participantId, assetIds }],
      },
      dir,
    );
    files.push(basename(issued));
  }
  try {
    if (multiSpace) {
      const { doorway, candidate } = scenes;
      issue("DEMO-D", add(doorway.image), {
        assist: true,
        target: "门洞两侧的房间 / Both sides of the doorway",
        instruction:
          "两室分别闭合。每侧选定一条门槛封口，有遮挡时按门框或墙脚推测。上点取房间墙顶，避开门楣。 / Close each room separately. Mark one threshold per side. Estimate the position if obscured. Use the room ceiling above the lintel.",
        spaces: { kind: "doorway", targets: doorway.targets },
      });
      issue("DEMO-C", add(candidate.image), {
        assist: true,
        target: "同图候选范围 / Alternative scopes",
        instruction:
          "按名称与图中位置分别围合各范围。允许范围重叠，逐一说明看不清的地方。 / Trace each named scope separately. Overlap is allowed. Note any uncertainty.",
        spaces: { kind: "candidate", targets: candidate.targets },
      });
    } else {
      const ids = add(scenes.room.image, scenes.oblique.image, scenes.alcove.image);
      for (const assist of [true, false]) {
        issue(assist ? "DEMO-A" : "DEMO-M", ids, {
          assist,
          ...(assist ? {level:true} : {}),
          target: "相机所在的房间 / Main room",
          instruction:
            "从墙顶拖到墙脚画一角，也可先点上端再点下端。留意斜墙和短墙，遮挡处可在定稿时备注。 / Drag each corner from ceiling to floor, or click the top then the bottom. Keep angled walls and short returns. Note any inferred corners.",
        });
      }
    }
    copyFileSync(multiSpace ? "help/spaces.txt" : "help/example.txt", join(dir, "README.txt"));
  } finally {
    project.close();
  }
  return files;
}

const zip = process.argv.includes("--zip");
const output = resolve(
  process.argv.slice(2).find((arg) => arg !== "--zip" && arg !== "--spaces") ||
    (zip ? "dist/release" : join("dist/release", name)),
);
if (zip) {
  mkdirSync(output, { recursive: true });
  const stage = mkdtempSync(join(output, ".pano-example-"));
  try {
    const files = generate(join(stage, name));
    const dest = join(output, "Pano" + name + "-" + RELEASE + ".zip");
    archivePortable(stage, name, files, dest);
    console.log("Packed", dest);
  } finally {
    rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
  }
} else generate(output);
