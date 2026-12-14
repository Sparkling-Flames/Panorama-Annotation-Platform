import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { Data, Resource, NtExecutable, NtExecutableResource } from "resedit";

export async function brandExecutable(exePath, role, version) {
  const exe = NtExecutable.from(readFileSync(exePath));
  const res = NtExecutableResource.from(exe);
  const name = basename(exePath, ".exe");
  const icon = Data.IconFile.from(readFileSync(new URL(`../src/ui/icons/${name}.ico`, import.meta.url)));
  const group = Resource.IconGroupEntry.fromEntries(res.entries)[0];
  Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    group.id,
    group.lang,
    icon.icons.map(({ data }) => data),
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
