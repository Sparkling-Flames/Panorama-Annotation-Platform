import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";

export function archivePortable(root, name, files, zip) {
  // The developer may have used the unpacked copy for actual work. Never archive
  // that directory recursively or remove anything the user has saved beside it.
  const stage = mkdtempSync(join(dirname(zip), ".pano-dist-"));
  try {
    for (const file of files) {
      const dest = join(stage, name, file);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(join(root, name, file), dest);
    }
    const temp = join(stage, "package.zip");
    execFileSync("tar.exe", ["-a", "-c", "-f", temp, "-C", stage, name], { windowsHide: true });
    renameSync(temp, zip);
  } finally {
    rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
  }
}

export function thirdPartyNotices(modules) {
  const licenses = [];
  for (const lib of [
    "react",
    "react-dom",
    "scheduler",
    "three",
    "lucide-react",
    "fflate",
    "jpeg-js",
    "pngjs",
  ]) {
    const dir = join(modules, lib);
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    const file = readdirSync(dir).find((n) => /^licen[sc]e(\.\w+)?$/i.test(n));
    if (!file) throw Error("Missing license for " + lib);
    licenses.push(lib + " " + pkg.version + "\n" + readFileSync(join(dir, file), "utf8"));
  }
  // jpeg-js/index.js requires both modules. Their upstream notices are separate
  // from the package-level BSD notice and do not survive bundling.
  for (const file of ["decoder.js", "encoder.js"]) {
    const source = readFileSync(join(modules, "jpeg-js", "lib", file), "utf8");
    const start = source.indexOf("Copyright");
    const end = source.indexOf("*/", start);
    if (start < 0 || end < 0) throw Error("Missing JPEG notice in " + file);
    const header = source.slice(start, end).trim();
    licenses.push("jpeg-js/lib/" + file + "\n" + header);
  }
  // Unmodified Apache 2.0 text and appendix from the locked build dependencies.
  const apache = readFileSync(join(modules, "detect-libc", "LICENSE"), "utf8");
  if (
    !apache.includes("Version 2.0, January 2004") ||
    !apache.includes("END OF TERMS AND CONDITIONS")
  )
    throw Error("Missing Apache 2.0 license text");
  licenses.push("jpeg-js/lib/decoder.js\n" + apache);
  return licenses.join("\n\n-------------------------\n\n");
}
