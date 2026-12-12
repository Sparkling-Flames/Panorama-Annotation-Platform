import { existsSync, mkdirSync } from "node:fs";
import { join, isAbsolute, extname } from "node:path";
import { atomicWrite, readJson } from "../media/files.ts";

export type Settings = { root: string; recent: string[] };
const folders = { issue: "01 发放", receive: "02 回收", export: "03 导出", backup: "04 备份" };
export class ProjectLibrary {
  private config: string;
  settings: Settings;
  constructor(base: string) {
    this.config = join(base, "project-library.json");
    this.settings = { root: join(base, "PanoLayoutData"), recent: [] };
    if (existsSync(this.config)) {
      try {
        const { root, recent } = readJson(this.config) as Settings;
        if (
          isAbsolute(root) &&
          Array.isArray(recent) &&
          recent.every((p) => isAbsolute(p) && extname(p).toLowerCase() === ".panoproj")
        )
          this.settings = { root, recent: recent.slice(0, 6) };
      } catch {
        /* Preferences never block opening the original file. */
      }
    }
  }
  private save(next: Settings) {
    atomicWrite(this.config, JSON.stringify(next));
    this.settings = next;
  }
  changeRoot(root: string) {
    this.save({ ...this.settings, root });
  }
  remember(path: string) {
    const others = this.settings.recent.filter((p) => p.toLowerCase() !== path.toLowerCase());
    this.save({ ...this.settings, recent: [path, ...others].slice(0, 6) });
  }
  forget(path: string) {
    this.save({ ...this.settings, recent: this.settings.recent.filter((p) => p !== path) });
  }
  folder(kind?: keyof typeof folders) {
    const dir = kind ? join(this.settings.root, folders[kind]) : this.settings.root;
    try {
      mkdirSync(dir, { recursive: true });
      return dir;
    } catch {
      return undefined;
    } // Still offer the native picker if an external drive is absent.
  }
  get backupRoot() {
    return join(this.settings.root, folders.backup, "自动");
  }
}
