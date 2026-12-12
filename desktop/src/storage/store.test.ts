import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "./store.ts";

test("WR1/EX4 事务写入失败不丢上一稿，独占写入和异地恢复", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pano-工作-"));
  const file = join(root, "本地.pano");
  const backup = join(root, "备份.pano");
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
  const db = Store.create(file, "work", { sequence: 1 }, new Map([["photo", Buffer.from([1, 9])]]));
  try {
    assert.throws(() => Store.create(file, "work", { sequence: 0 }));
    assert.throws(() => Store.open(file, "work"));
    assert.throws(() => db.commit({ sequence: 2 }, new Map([["photo", Buffer.from([5])]])));
    assert.equal(db.state.sequence, 1);
    assert.deepEqual(db.image("photo"), Buffer.from([1, 9]));
    db.commit({ sequence: 3 });
  } finally {
    db.close();
  }
  assert.throws(() => Store.open(file, "project"));
  copyFileSync(file, backup);
  const recovery = Store.open<{ sequence: number }>(backup, "work");
  try {
    assert.deepEqual(recovery.state, { sequence: 3 });
    assert.deepEqual(recovery.image("photo"), Buffer.from([1, 9]));
  } finally {
    recovery.close();
  }
  assert.throws(() => Store.open(join(root, "missing"), "work"));
  assert.ok(!existsSync(join(root, "missing")));
});

test("EX4 不支持的新版存储保持原样", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pano-db-"));
  const file = join(root, "project.panoproj");
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
  Store.create(file, "project", { name: "One" }).close();
  const future = new DatabaseSync(file);
  future.exec("PRAGMA user_version=999");
  future.close();
  assert.throws(() => Store.open(file, "project"), /版本|version/);
  const read = new DatabaseSync(file, { readOnly: true });
  assert.equal(read.prepare("PRAGMA user_version").get()?.user_version, 999);
  read.close();
});
