import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { unzipSync } from "fflate";
import { archivePortable } from "../scripts/distribution.mjs";

test("repacking the Windows program keeps local data on disk and out of the ZIP", (t) => {
  const root = mkdtempSync(join(process.cwd(), "pano-pack-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
  const app = "PanoLabel";
  const zip = join(root, "release.zip");
  const allowed = [
    "PanoLabel.exe",
    "README.txt",
    "THIRD-PARTY.txt",
    "locales/en-US.pak",
    "resources/app/main.cjs",
  ];
  const privateFiles = [
    "user.panotask",
    "answer.panoresult",
    "test.panoproj",
    "locales/notes.txt",
    "resources/app/previous.js",
  ];
  for (const file of [...allowed, ...privateFiles]) {
    const path = join(root, app, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file);
  }
  archivePortable(root, app, allowed, zip);
  const entries = unzipSync(readFileSync(zip));
  assert.ok(entries[app + "/"], "the ZIP includes the program's top directory");
  assert.deepEqual(
    Object.keys(entries)
      .filter((filename) => !filename.endsWith("/"))
      .sort(),
    allowed.map((filename) => app + "/" + filename).sort(),
  );
  for (const file of privateFiles) assert.equal(readFileSync(join(root, app, file), "utf8"), file);
});
