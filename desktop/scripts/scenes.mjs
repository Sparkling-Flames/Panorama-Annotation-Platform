import { existsSync, readFileSync } from "node:fs";

const config = process.env.PANO_SCENES || "samples/local.json";
if (!existsSync(config)) {
  throw Error(
    "请先配置本机练习图和验收点位，见 samples/README.md。仅打包程序请用 npm run package。",
  );
}
export const scenes = JSON.parse(readFileSync(config, "utf8").replace(/^\uFEFF/, ""));
