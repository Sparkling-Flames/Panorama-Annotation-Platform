import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { RELEASE } from "../src/contracts.ts";

// Screens come from the packaged EXEs. The resulting guide stays local and works under file://.
const evidence = "tmp/flows";
const screens = {
  texture: "PanoLabel-texture.png",
  fit: "PanoLabel-fit.png",
  oblique: "PanoLabel-oblique.png",
  alcove: "PanoLabel-alcove.png",
  review: "PanoProject-review.png",
};
let html = readFileSync("help/guide.html", "utf8").replaceAll("{{version}}", RELEASE);
for (const [key, file] of Object.entries(screens)) {
  html = html.replace(
    "{{" + key + "}}",
    "data:image/png;base64," + readFileSync(join(evidence, file)).toString("base64"),
  );
}
if (html.includes("{{")) throw Error("Missing local illustration");
mkdirSync("dist/release", { recursive: true });
writeFileSync("dist/release/先看这里.html", html);
