import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { button, clean, importResults } from "./windows.mjs";
import { reviewSession } from "./review-session.mjs";
import { checkRoom } from "./oracle.mjs";

// Synthetic calibration panorama. No private photos or package fixtures needed on CI.
function pattern(file) {
  const image = new PNG({ width: 1024, height: 512 });
  for (let y = 0; y < 512; y++)
    for (let x = 0; x < 1024; x++) {
      const k = 4 * (y * 1024 + x);
      image.data[k] = 45 + Math.floor(x / 64) * 10;
      image.data[k + 1] = y < 190 ? 182 : y > 315 ? 65 : 133;
      image.data[k + 2] = x % 128 < 4 ? 230 : 92;
      image.data[k + 3] = 255;
    }
  writeFileSync(file, PNG.sync.write(image));
}

// Each row lists physical corners. Change start, direction and endpoint errors independently.
const order = [
  [0, 1, 2, 3],
  [1, 2, 3, 0],
  [3, 2, 1, 0],
  [2, 3, 0, 1],
  [1, 0, 3, 2],
  [0, 1, 2, 3],
];
function clicks(i) {
  return order[i].map((j) => [
    128 + 256 * j + ((i + j * 2) % 5) - 2,
    188 + ((i * 3 + j) % 7),
    314 + ((i + j * 3) % 5) - 2,
  ]);
}
const accept = ["shown", "accepted"];
const actions = [
  [],
  [accept],
  [accept, accept],
  [["shown", "dismissed"]],
  [[...accept, "undone"]],
  [accept],
];
const median6 = (values) => {
  values.sort((a, b) => a - b);
  return (values[2] + values[3]) / 2;
};

test(
  "六人同组 · 未用、规整、等高、拒绝、撤销、手改 → 共识与逐票追溯",
  { timeout: 240000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "PanoChart-"));
    t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
    const image = join(dir, "calibration.png");
    pattern(image);
    const widths = [];
    async function afterClose(page, i, width) {
      widths.push(width);
      const click = (name) => button(page, name).click();
      if (!i) return;
      await click("整圈拉直预览");
      if (i === 3) return click("放弃建议");
      await click("采用建议");
      if (i === 2) {
        await click("统一层高");
        await click("采用层高");
      }
      if (i === 4) await click("撤销");
      if (i === 5) {
        await click("选择第 1 个角");
        await click("上点");
        const y = page.getByLabel("原图 Y", { exact: true });
        await y.fill("182.25");
        await y.press("Enter");
      }
    }
    const { root, owner, page, results, codes } = await reviewSession(
      t,
      { image, target: "四角校准图" },
      clicks,
      { count: 6, afterClose },
    );
    const drafts = results.map((file, i) => {
      const rev = JSON.parse(readFileSync(file, "utf8")).items[0].revisions[0];
      const { ring, previews } = rev;
      assert.deepEqual(
        previews.map((p) => p.actions),
        actions[i],
        codes[i],
      );
      const [fit, level] = previews;
      assert.equal(ring.pairs.length, 4);
      if (fit) {
        assert.equal(fit.options.method, "straighten");
        if (i === 3 || i === 4) assert.deepEqual(ring, fit.input);
        else if (i !== 5) {
          checkRoom(fit, level, ring);
          assert.deepEqual(ring, (level ?? fit).output);
        }
        if (level) {
          assert.equal(level.options.level.from, fit.id);
          assert.deepEqual(level.input, fit.output);
        }
        if (i === 5) {
          assert.equal(ring.pairs[0].top.source, "manual");
          assert.equal(ring.pairs[0].top.v, 182.25 / 512);
          assert.notEqual(ring.pairs[0].top.v, fit.output.pairs[0].top.v);
        }
      }
      for (const [k, [x, y, z]] of clicks(i).entries()) {
        const pair = ring.pairs[k];
        for (const [key, u, v] of [
          ["top", x, y],
          ["bottom", x + 1, z],
        ]) {
          const p = pair[key].original;
          assert.ok(
            Math.abs(p.u - u / 1024) <= 1.5 / widths[i] && Math.abs(p.v - v / 512) <= 3 / widths[i],
            codes[i] + " 原点 " + k + " " + key,
          );
          if (fit) {
            const start = fit.input.pairs[k][key];
            assert.equal(start.id, pair[key].id);
            assert.deepEqual(p, { u: start.u, v: start.v });
          }
        }
      }
      return rev;
    });
    await importResults(owner, ...results.toReversed());
    await button(page, "多人复核").click();
    await button(page, "采纳共识").click();
    await page.getByLabel("复核人代号").fill("R-MIX");
    await page.getByLabel("复核依据").fill("脚本演练，逐人核对工具操作与首稿");
    await button(page, "保存复核版本").click();
    await clean(page);
    const out = join(root, "reviews.json");
    await owner.pick(out);
    await button(page, "导出复核").click();
    await clean(page);
    const [review] = JSON.parse(readFileSync(out, "utf8")).reviews;
    const c = review.algorithm;
    assert.equal(c.N, 6);
    assert.equal(c.policy.assist, true);
    assert.deepEqual(c.inputs.map((p) => p.participantId).sort(), codes);
    for (const p of c.inputs) {
      const i = codes.indexOf(p.participantId);
      assert.equal(p.revisionId, drafts[i].id);
      assert.equal(p.shown, i !== 0);
      assert.equal(
        p.accepted,
        i !== 0 && i !== 3,
        p.participantId + " 曾经采用，撤销后仍保留操作历史",
      );
      assert.deepEqual(p.ring, drafts[i].ring);
    }
    assert.equal(c.groups.length, 4);
    assert.equal(c.ring.pairs.length, 4);
    assert.equal(c.walls.length, 4);
    for (const wall of c.walls) assert.deepEqual(wall.direct.slice().sort(), codes);
    const matched = new Set();
    for (const group of c.groups) {
      assert.equal(group.selected, true);
      assert.deepEqual(group.members.map((p) => p.participantId).sort(), codes);
      const corner = group.members.find((m) => m.participantId === codes[0]).index;
      matched.add(corner);
      const expected = drafts.map((d, i) => d.ring.pairs[order[i].indexOf(corner)]);
      for (const m of group.members) {
        const i = codes.indexOf(m.participantId);
        assert.equal(m.index, order[i].indexOf(corner));
        assert.deepEqual(m.pair, expected[i]);
      }
      // This pattern stays away from the seam. Production corner-1 uses submitted pairs.
      const pair = c.ring.pairs.find((p) => p.id === group.id);
      const u = median6(expected.map((p) => (p.top.u + p.bottom.u) / 2));
      for (const side of ["top", "bottom"]) {
        assert.ok(Math.abs(pair[side].u - u) < 1e-10);
        assert.equal(pair[side].v, median6(expected.map((p) => p[side].v)));
      }
    }
    assert.equal(matched.size, 4);
    assert.deepEqual(review.expert.reference, c.ring);
  },
);
