import { closeSync, existsSync, openSync, unlinkSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { FORMAT } from "../contracts.ts";

type Kind = "work" | "project";

// One portable SQLite file contains one transactionally consistent snapshot and immutable image blobs.
// The lock is held for this window's lifetime, including while the user is idle.
function connect(path: string) {
  const db = new DatabaseSync(path, { allowExtension: false });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL;");
    db.exec("BEGIN EXCLUSIVE; COMMIT;");
    return db;
  } catch (err) {
    db.close();
    throw new Error("文件正被使用或不可写 / File is in use or not writable: " + String(err));
  }
}

export class Store<T> {
  private db: DatabaseSync;
  private saved: T;
  readonly path: string;
  private constructor(db: DatabaseSync, path: string, initial: T) {
    this.db = db;
    this.path = path;
    this.saved = initial;
  }

  get state() {
    return this.saved;
  }
  static create<T>(
    path: string,
    kind: Kind,
    initial: T,
    images: Map<string, Buffer> = new Map(),
  ): Store<T> {
    // Never truncate an existing project, even if a save dialog returned its path.
    closeSync(openSync(path, "wx"));
    let db: DatabaseSync | undefined;
    try {
      db = connect(path);
      db.exec(
        "PRAGMA user_version=" +
          FORMAT +
          "; CREATE TABLE workspace(kind TEXT PRIMARY KEY, data TEXT NOT NULL);" +
          "CREATE TABLE media(id TEXT PRIMARY KEY, data BLOB NOT NULL)",
      );
      db.prepare("INSERT INTO workspace VALUES (?,?)").run(kind, "null");
      const store = new Store(db, path, initial);
      store.commit(initial, images);
      return store;
    } catch (err) {
      db?.close();
      unlinkSync(path);
      throw err;
    }
  }

  static open<T>(path: string, kind: Kind): Store<T> {
    if (!existsSync(path)) throw Error("找不到工作文件 / File not found");
    const db = connect(path);
    try {
      if (db.prepare("PRAGMA user_version").get()?.user_version !== FORMAT)
        throw Error("存储版本不兼容，请使用兼容版本打开 / Incompatible storage version");
      const row = db.prepare("SELECT data FROM workspace WHERE kind=?").get(kind);
      if (!row || typeof row.data !== "string") throw Error("文件类型不匹配 / Wrong file type");
      const obj = JSON.parse(row.data) as T;
      if (!obj) throw Error("文件写入未完成 / Incomplete workspace");
      return new Store(db, path, obj);
    } catch (err) {
      db.close();
      throw err;
    }
  }

  image(id: string) {
    const row = this.db.prepare("SELECT data FROM media WHERE id=?").get(id);
    if (!(row?.data instanceof Uint8Array)) throw Error("素材缺失 / Missing image");
    return Buffer.from(row.data.buffer, row.data.byteOffset, row.data.byteLength);
  }
  sizes() {
    return new Map(
      this.db
        .prepare("SELECT id,length(data) AS size FROM media")
        .all()
        .map((r) => [String(r.id), Number(r.size)]),
    );
  }
  commit(data: T, images: Map<string, Buffer> = new Map()) {
    const raw = JSON.stringify(data);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (images.size) {
        const insert = this.db.prepare("INSERT INTO media (id,data) VALUES (?,?)");
        for (const [id, bytes] of images) insert.run(id, bytes);
      }
      this.db.prepare("UPDATE workspace SET data=?").run(raw);
      this.db.exec("COMMIT");
      this.saved = data;
    } catch (err) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw err;
    }
  }
  snapshot(path: string) {
    this.db.prepare("VACUUM INTO ?").run(path);
  }
  close() {
    this.db.close();
  }
}
