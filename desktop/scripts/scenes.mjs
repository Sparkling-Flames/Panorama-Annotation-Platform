import { existsSync, readFileSync } from "node:fs";

export const multiSpace = process.argv.includes("--spaces");
const config = multiSpace
  ? process.env.PANO_SPACES || "samples/spaces.local.json"
  : process.env.PANO_SCENES || "samples/local.json";
if (!existsSync(config)) {
  throw Error("未找到 " + config + "，请参阅 samples/README.md。仅打包程序请用 npm run package。");
}
export const scenes = JSON.parse(readFileSync(config, "utf8").replace(/^\uFEFF/, ""));
