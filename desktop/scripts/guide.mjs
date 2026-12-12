import { copyFileSync, existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { RELEASE } from "../src/contracts.ts";

// All images and projects come from the same packaged-app walkthrough.
// Keep scripted responses out of the two clean practice packages.
const evidence = "tmp/flows";
const preview = join("dist/preview", RELEASE);
const local = {
  "fit.panotask": "01-曼哈顿.panotask",
  "fit.panobackup": "01-曼哈顿.panobackup",
  "fit.panoproj": "01-曼哈顿.panoproj",
  "two-rooms.panoproj": "02-门洞两室.panoproj",
  "three-scopes.panoproj": "03-三个候选.panoproj",
  "short-wall.panoproj": "04-多人复核.panoproj",
};
const owner = new Set(["review", "consensus", "minority", "define", "candidates", "door-review"]);
const html = readFileSync("help/guide.html", "utf8")
  .replaceAll("{{version}}", RELEASE)
  .replace(/{{([a-z-]+)}}/g, (_, tag) => {
    const file = (owner.has(tag) ? "PanoProject-" : "PanoLabel-") + tag + ".png";
    return "data:image/png;base64," + readFileSync(join(evidence, file)).toString("base64");
  });
if (html.includes("{{")) throw Error("Missing local illustration");
mkdirSync("dist/release", { recursive: true });
mkdirSync(preview, { recursive: true });
for (const [file, name] of Object.entries(local)) {
  const dest = join(preview, name);
  if (!existsSync(dest)) copyFileSync(join(evidence, file), dest);
}
for (const file of [
  "PanoLabel-stroke",
  "PanoLabel-gentle",
  "PanoLabel-snap",
  "PanoLabel-setup",
  "PanoLabel-oblique",
  "PanoLabel-door-plan",
  "PanoLabel-door-model",
  "PanoLabel-door-final",
  "PanoProject-consensus",
  "PanoProject-minority",
]) {
  copyFileSync(join(evidence, file + ".png"), join(preview, file + ".png"));
}
copyFileSync("help/walkthrough.txt", join(preview, "README.txt"));
writeFileSync("dist/release/先看这里.html", html);
