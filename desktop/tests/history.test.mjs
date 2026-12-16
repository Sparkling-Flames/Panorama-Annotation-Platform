// Local replay only. Read the project ledger without opening it for migration.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { parse } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { rows } from "../src/project/rows.ts";
import { imageTargets } from "../src/project/targets.ts";
import { compare } from "../src/consensus/index.ts";

function snapshot() {
  const db = new DatabaseSync(process.env.PANO_HISTORY || "dist/管理者试用/历史标注复核.panoproj", {
    readOnly: true,
    allowExtension: false,
  });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
    return JSON.parse(db.prepare("SELECT data FROM workspace WHERE kind='project'").get().data);
  } finally {
    db.close();
  }
}

function median(values) {
  const a = values.toSorted((x, y) => x - y);
  return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2;
}

function audit(c) {
  const inputs = new Map(c.inputs.map((p) => [p.participantId, p]));
  assert.equal(inputs.size, c.N);
  const used = new Set();
  for (const g of c.groups) {
    const ids = new Set(g.members.map((m) => m.participantId));
    assert.equal(ids.size, g.members.length, "同一人重复计票");
    assert.equal(g.selected, ids.size * 2 >= c.N, "未按至少半数入选");
    for (const m of g.members) {
      const person = inputs.get(m.participantId);
      assert.equal(m.recordId, person.recordId);
      assert.equal(m.revisionId, person.revisionId);
      const p = person.ring.pairs[m.index];
      assert.deepEqual(m.pair, p);
      assert.ok(!used.has(p), "同一点出现在多个组");
      used.add(p);
    }
  }
  assert.equal(
    used.size,
    c.inputs.reduce((sum, p) => sum + p.ring.pairs.length, 0),
  );
  if (!c.ring) {
    assert.ok(c.issues.length);
    return;
  }
  assert.equal(c.issues.length, 0);
  assert.equal(c.ring.pairs.length, c.groups.filter((g) => g.selected).length);
  assert.equal(new Set(c.order).size, c.ring.pairs.length);
  assert.deepEqual(
    c.walls.map((w) => [w.a, w.b]),
    c.order.map((a, i) => [a, c.order[(i + 1) % c.order.length]]),
  );
  assert.deepEqual(
    c.ring.pairs.map((p) => p.id),
    c.order,
  );
  for (const p of c.ring.pairs) {
    const group = c.groups.find((g) => g.id === p.id);
    assert.ok(group.selected);
    // Unwrap around the exported ray and independently average each pair on the unit circle.
    const errors = group.members.map(({ pair: { top, bottom } }) => {
      const a = 2 * Math.PI * (top.u - p.top.u),
        b = 2 * Math.PI * (bottom.u - p.top.u);
      return Math.atan2(Math.sin(a) + Math.sin(b), Math.cos(a) + Math.cos(b));
    });
    assert.ok(Math.abs(median(errors)) < 1e-9, "水平位置未取支持者的跨缝中位数");
    assert.equal(p.top.u, p.bottom.u);
    for (const key of ["top", "bottom"]) {
      assert.equal(p[key].v, median(group.members.map((m) => m.pair[key].v)));
    }
  }
  for (const wall of c.walls) {
    const direct = [];
    for (const [id, person] of inputs) {
      const indices = [wall.a, wall.b].map(
        (g) => c.groups.find((x) => x.id === g).members.find((m) => m.participantId === id)?.index,
      );
      const gap = Math.abs(indices[0] - indices[1]);
      if (gap === 1 || gap === person.ring.pairs.length - 1) direct.push(id);
    }
    assert.deepEqual(wall.direct.toSorted(), direct.sort(), "墙段直连与个人环序不符");
  }
}

test("历史手稿回放 · 逐人、逐角、逐墙复核", (t) => {
  const baseline = JSON.parse(readFileSync(new URL("./history.local", import.meta.url), "utf8"));
  const project = snapshot();
  const byImage = Map.groupBy(rows(project), (r) => r.task.media.id);
  let people = 0,
    teams = 0,
    closed = 0,
    angles = 0,
    walls = 0;
  const images = new Set();
  let example = false;
  for (const asset of project.assets) {
    const team = byImage.get(asset.id) ?? [];
    for (const job of imageTargets(team, project.reviews)) {
      if (job.space || job.method !== "manual" || job.n < 3) continue;
      const c = compare(team, job.taskId, job.filter);
      assert.ok(c.inputs.every((p) => p.program === "历史转换-v2.1-manual" && !p.ring.closure));
      audit(c);
      images.add(asset.id);
      people += c.N;
      teams++;
      if (c.ring) closed++;
      angles += c.ring?.pairs.length ?? 0;
      walls += c.walls.length;
      if (parse(asset.name).name === baseline.image && job.target === baseline.target) {
        example = true;
        assert.equal(c.N, baseline.n);
        assert.deepEqual(
          c.groups.filter((g) => g.selected).map((g) => g.members.length),
          baseline.votes,
        );
        assert.deepEqual(
          c.walls.map((w) => w.direct.length),
          baseline.direct,
        );
      }
    }
  }
  t.diagnostic(JSON.stringify({ images: images.size, teams, people, closed, angles, walls }));
  assert.ok(example, "缺少已复核的分歧样本");
  assert.deepEqual(
    [images.size, teams, people, closed],
    baseline.totals,
    "历史样本或结果发生变化，请核对基线",
  );
});
