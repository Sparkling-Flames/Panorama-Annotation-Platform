import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RELEASE as version } from "../src/contracts.ts";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
export const apps = { project: "PanoProject", worker: "PanoLabel" };
export { version };
export const windows = path.resolve(process.env.PANO_APP_DIR || "dist/windows");
for (const [role, name] of Object.entries(apps)) {
  const outdir = path.join(windows, name, "resources/app");
  mkdirSync(outdir, { recursive: true });
  const options = {
    bundle: true,
    outdir,
    minify: true,
    legalComments: "eof",
    define: { "process.env.NODE_ENV": '"production"', __APP_VERSION__: JSON.stringify(version) },
  };
  const main = await build({
    ...options,
    platform: "node",
    format: "cjs",
    target: "node22",
    outExtension: { ".js": ".cjs" },
    external: ["electron"],
    entryPoints: {
      main: "src/main/" + role + ".ts",
      preload: "src/main/preload.ts",
      engine: "src/main/" + role + "Engine.ts",
    },
    metafile: true,
  });
  const ui = await build({
    ...options,
    platform: "browser",
    loader: { ".svg": "dataurl" },
    target: "chrome138",
    format: "iife",
    entryPoints: { app: "src/app/" + role + ".tsx" },
    jsx: "automatic",
    metafile: true,
  });
  const files = [...Object.keys(main.metafile.inputs), ...Object.keys(ui.metafile.inputs)];
  const leak = files.find(
    (f) =>
      f.startsWith("../frontend/") ||
      (role === "worker" &&
        /^(?:src\/(?:main|app|ui)\/project|src\/(?:project|evidence|consensus|review|allocation)\/)/.test(
          f,
        )),
  );
  if (leak) throw Error("Unexpected cross-product import: " + leak);
  writeFileSync(
    path.join(outdir, "package.json"),
    JSON.stringify({ name, version, main: "main.cjs" }),
  );
  writeFileSync(
    path.join(outdir, "index.html"),
    readFileSync("src/ui/index.html", "utf8").replaceAll("{{name}}", name),
  );
  console.log("Built", name, version);
}
