import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { PNG } from "pngjs";
import { Data, Resource, NtExecutable, NtExecutableResource } from "resedit";

// Render the same geometric room mark as the toolbar, including small taskbar sizes.
function makeIcon(size, role) {
  const background = role === "project" ? [39, 71, 133] : [51, 99, 238];
  const light = role === "project" ? [200, 226, 255] : [254, 254, 255];
  const img = new PNG({ width: size, height: size });
  const lines = [
    [7, 11, 18, 5.5],
    [18, 5.5, 29, 11],
    [7, 11, 18, 17],
    [29, 11, 18, 17],
    [7, 17, 18, 23],
    [29, 17, 18, 23],
    [7, 23, 18, 29],
    [29, 23, 18, 29],
    [7, 11, 7, 23],
    [29, 11, 29, 23],
    [18, 17, 18, 29],
  ];
  const half = size < 24 ? 1.17 : 0.95;
  function onLine(x, y, [a, b, c, d]) {
    const u = c - a,
      v = d - b;
    const t = Math.max(0, Math.min(1, ((x - a) * u + (y - b) * v) / (u * u + v * v)));
    return (x - a - u * t) ** 2 + (y - b - v * t) ** 2 <= half * half;
  }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const idx = 4 * (y * size + x);
      let alpha = 0,
        fg = 0;
      for (let a = 0; a < 3; a++)
        for (let b = 0; b < 3; b++) {
          const u = ((x + (a + 0.5) / 3) * 36) / size,
            v = ((y + (b + 0.5) / 3) * 36) / size;
          if (
            Math.max(0, Math.abs(u - 18) - 9) ** 2 + Math.max(0, Math.abs(v - 18) - 9) ** 2 >
            8.5 ** 2
          )
            continue;
          alpha++;
          if (lines.some((line) => onLine(u, v, line))) fg++;
        }
      if (!alpha) continue;
      for (let j = 0; j < 3; j++)
        img.data[idx + j] = Math.round(background[j] + ((light[j] - background[j]) * fg) / alpha);
      img.data[idx + 3] = Math.round((255 * alpha) / 9);
    }
  return Data.RawIconItem.from(PNG.sync.write(img), size, size, 32);
}

export async function brandExecutable(exePath, role, version) {
  const exe = NtExecutable.from(readFileSync(exePath));
  const res = NtExecutableResource.from(exe);
  const group = Resource.IconGroupEntry.fromEntries(res.entries)[0];
  Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    group.id,
    group.lang,
    [16, 24, 32, 48, 64, 96, 128, 256].map((n) => makeIcon(n, role)),
  );
  const vi = Resource.VersionInfo.fromEntries(res.entries)[0];
  const [locale] = vi.getAllLanguagesForStringValues();
  vi.setFileVersion(version, locale.lang);
  vi.setProductVersion(version, locale.lang);
  vi.setStringValues(locale, {
    ProductName: role === "project" ? "PanoLayout Projects" : "PanoLayout Annotator",
    FileDescription:
      role === "project" ? "PanoLayout 全景标注 · 项目端" : "PanoLayout 全景标注 · 标注端",
    InternalName: basename(exePath),
    OriginalFilename: basename(exePath),
  });
  vi.removeStringValue(locale, "CompanyName");
  vi.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  writeFileSync(exePath, Buffer.from(exe.generate()));
}
