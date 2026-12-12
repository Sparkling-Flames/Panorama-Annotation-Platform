import test from "node:test";
import assert from "node:assert/strict";
import { SaveQueue, type SaveStatus } from "./saveQueue.ts";

test("WR1 定稿等待所有写入，旧序号返回不得把下一笔标成已保存", async () => {
  const states: SaveStatus[] = [];
  const started: number[] = [];
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const q = new SaveQueue<number>(
    async (value) => {
      started.push(value);
      await (value === 1 ? first.promise : second.promise);
    },
    (status) => states.push(status),
  );
  q.push(1);
  q.push(2);
  let finished = false;
  const done = q.flush().then(() => {
    finished = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started, [1]);
  first.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(finished, false);
  assert.equal(states.at(-1)?.kind, "saving");
  assert.deepEqual(started, [1, 2]);
  second.resolve();
  await done;
  assert.equal(states.at(-1)?.kind, "saved");
});

test("WR1 失败保留最新内存稿，可显式重试", async () => {
  let fail = true;
  const writes: number[] = [];
  const states: SaveStatus[] = [];
  const q = new SaveQueue<number>(
    async (value) => {
      if (fail) throw Error("disk full");
      writes.push(value);
    },
    (s) => states.push(s),
  );
  q.push(7);
  await assert.rejects(q.flush(), /disk full/);
  assert.equal(states.at(-1)?.kind, "error");
  fail = false;
  q.retry();
  await q.flush();
  assert.deepEqual(writes, [7]);
  assert.equal(states.at(-1)?.kind, "saved");
});
