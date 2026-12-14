import assert from "node:assert/strict";
import test from "node:test";
import { CLOCK, type Job, type Manifest } from "../contracts.ts";
import { addPair, closeRing } from "../editor/editing.ts";
import { validateDraft, validateResult, validateWork } from "../validation/index.ts";
import {
  consent,
  createWork,
  current,
  finish,
  revise,
  cancelRevision,
  select,
  skip,
  saveDraft,
  resultFor,
  reopen,
} from "./work.ts";
import { Timer } from "./time.ts";
import { accept, recordPreview, undo } from "./history.ts";
import { ENGINE_VERSION, fit, unproject } from "../geometry/index.ts";
import { issue } from "../project/issue.ts";
import type { Project } from "../project/model.ts";

const id = crypto.randomUUID();
const job: Job = {
  id: crypto.randomUUID(),
  taskId: crypto.randomUUID(),
  media: {
    id,
    file: "media/" + id + ".jpg",
    width: 1024,
    height: 512,
    mime: "image/jpeg",
    bytes: 45014,
  },
  purpose: "formal",
  assist: true,
  target: "起居室",
  instruction: "标记房间边界",
};
const job2 = { ...job, id: crypto.randomUUID(), taskId: crypto.randomUUID(), assist: false };
const m: Manifest = {
  format: "panotask",
  version: 1,
  requires: ["single-room", "manhattan"],
  notice: { version: "N1", text: "任务说明" },
  projectId: "prj",
  packageId: "pack",
  participantId: "甲",
  batchId: "batch",
  tasks: [job, job2],
};
const start = () => consent(createWork(m));

test("MA4 受阻次数随草稿恢复和回件保留，修订重新计数，旧版不补零", () => {
  const w = start();
  const draft = current(w).draft!;
  draft.drawing.blockedFits = 2;
  draft.outcome = "partial";
  draft.note = "遮挡";
  const done = finish(reopen(validateWork(structuredClone(w))));
  const result = resultFor(done);
  const rev = result.items[0].revisions[0];
  assert.equal(rev.blockedFits, 2);
  assert.deepEqual(rev.previews, []);
  assert.equal(current(revise(done)).draft!.drawing.blockedFits, 0);
  rev.blockedFits = -1;
  assert.throws(() => validateResult(result, m), /blockedFits/);
  delete rev.blockedFits;
  assert.equal(validateResult(result, m).items[0].revisions[0].blockedFits, undefined);
});

test("MA8 共用本人对侧定稿方向，保护封口，撤销与回件可追溯，旧包不混组", () => {
  const project: Project = {
    id: m.projectId,
    name: "Door",
    assets: [{ ...job.media, name: "door.jpg" }],
    packages: [],
    received: [],
    reported: {},
    disabled: [],
    choices: [],
  };
  const plan = {
    ...job,
    notice: "notice",
    allocations: [{ participantId: "P1", assetIds: [id] }],
    spaces: {
      kind: "doorway" as const,
      targets: [
        { label: "Kitchen", anchor: { u: 0.1, v: 0.4 } },
        { label: "Hall", anchor: { u: 0.6, v: 0.5 } },
      ],
    },
  };
  const [pack] = issue(project, plan);
  assert.ok(pack.requires.includes("door-axis-1"));
  const old = { ...pack, requires: pack.requires.filter((x) => x !== "door-axis-1") };
  validateWork(createWork(old));
  project.packages.push(old);
  const [later] = issue(project, {
    ...plan,
    allocations: [{ participantId: "P2", assetIds: [id] }],
  });
  assert.notEqual(later.tasks[0].taskId, pack.tasks[0].taskId);
  const [a, b] = pack.tasks;
  let work = consent(createWork(pack));
  function outline(z: number, far: number, error: number) {
    const draft = current(work).draft!;
    let ring = draft.drawing.ring;
    for (const [x, y] of [
      [-1, z],
      [1, z],
      [1 + error, far],
      [-1 + error, far + error],
    ]) {
      const { top, bottom } = unproject(x, y, 2);
      ring = addPair(ring, top, bottom);
    }
    ring = closeRing(ring);
    const [from, to] = ring.pairs;
    ring.closure = { groupId: a.space!.groupId, from: from.id, to: to.id, evidence: "visible" };
    return { ...draft, drawing: { ...draft.drawing, ring, sequence: 6 } };
  }
  work = finish(saveDraft(work, a.id, outline(0, -2, 0)));
  const source = current(work).revisions[0];
  work = select(work, b.id);
  const draft = outline(0.1, 2, 0.03);
  const { ring } = draft.drawing;
  const options = { method: "straighten" as const, peer: { revisionId: source.id, angle: 0 } };
  const fitB = fit(ring, options);
  assert.ok(fitB.ok && fitB.angle === 0);
  assert.deepEqual(fitB.ring.pairs.slice(0, 2), ring.pairs.slice(0, 2));
  const shown = recordPreview(draft.drawing, options, fitB, ENGINE_VERSION, true);
  const applied = accept(shown, shown.previews[0].id, true);
  assert.deepEqual(undo(applied).ring, ring);
  work = finish(saveDraft(work, b.id, { ...draft, drawing: applied }));
  const result = resultFor(validateWork(structuredClone(work)));
  assert.deepEqual(result.items[0].revisions[0], source);
  assert.throws(() => validateResult(result, old), /对侧|peer/i);
  result.items[1].revisions[0].previews[0].options.peer!.revisionId = "other";
  assert.throws(() => validateResult(result, pack), /对侧|peer/i);
});

test("DR1 同组自报其他空间随首版和修订回读，拒绝原侧、未知目标及返工越界", () => {
  const tasks: Job[] = [job, job2].map((j, i) => ({
    ...j,
    assist: true,
    space: {
      kind: "candidate",
      groupId: "group",
      key: i ? "B" : "A",
      label: i ? "餐厅" : "客厅",
      anchor: { u: i ? 0.7 : 0.2, v: 0.6 },
    },
  }));
  const manifest = { ...m, tasks, requires: [...m.requires, "spaces-1"] };
  const work = consent(createWork(manifest));
  const draft = current(work).draft!;
  const ring = closeRing(
    [0, 0.25, 0.5, 0.75].reduce(
      (r, u) => addPair(r, { u, v: 0.25 }, { u, v: 0.75 }),
      draft.drawing.ring,
    ),
  );
  const response = {
    ...draft,
    actual: "other",
    actualSpaceKey: "B",
    drawing: { ...draft.drawing, ring, sequence: 5 },
  };
  const saved = saveDraft(work, job.id, response);
  assert.throws(() => finish(saved), /原因/);
  const done = finish(saveDraft(saved, job.id, { ...response, note: "沿餐厅绘制" }));
  const revised = validateWork(JSON.parse(JSON.stringify(revise(done))));
  assert.equal(current(revised).draft?.actualSpaceKey, "B");
  const result = resultFor(revised);
  const item = result.items[0];
  assert.equal(item.space?.key, "A");
  assert.equal(item.revisions[0].actual, "other");
  assert.equal(item.revisions[0].actualSpaceKey, "B");
  for (const invalid of [
    { actualSpaceKey: "A" },
    { actualSpaceKey: "C" },
    { actualSpaceKey: undefined },
    { actual: "specified" },
  ]) {
    const changed = structuredClone(result);
    Object.assign(changed.items[0].revisions[0], invalid);
    assert.throws(() => validateResult(changed, manifest), /actualSpaceKey/);
  }
  assert.throws(() => validateDraft(response, job, m.tasks), /actualSpaceKey/);
  const rework = {
    ...tasks[0],
    source: {
      assignmentId: job.id,
      revisionId: "old",
      recordId: "source",
      ring,
      feedback: "核对空间",
    },
  };
  assert.throws(() => validateDraft(response, rework, tasks), /actualSpaceKey/);
});

test("EX3/WR2 只有确认告知后才能开画，跳过后可回访并保留草稿", () => {
  const unopened = createWork(m);
  assert.equal(unopened.consent, null);
  assert.equal(unopened.items[job.id].draft, null);
  assert.throws(() => select(unopened, job2.id));
  assert.throws(() => finish(unopened));
  const work = start();
  assert.equal(work.consent?.version, "N1");
  const draft = current(work).draft!;
  const skipped = skip(work);
  assert.equal(skipped.selected, job2.id);
  assert.equal(skipped.items[job.id].skipped, true);
  const back = select(skipped, job.id);
  assert.deepEqual(current(back).draft, draft);
  assert.throws(() => resultFor(back));
  assert.throws(() => finish(back));
  assert.throws(() => saveDraft(back, job.id, { ...draft, id: "different-round" }));
  assert.throws(() => saveDraft(back, job2.id, draft));
});

test("WR2–3 只能交回定稿。后补版本与首版分别保留，丢弃修订不改首版", () => {
  const w = start();
  const draft = { ...current(w).draft!, outcome: "partial" as const };
  assert.throws(() => finish(saveDraft(w, job.id, draft)));
  const done = finish(saveDraft(w, job.id, { ...draft, note: "窗帘遮挡" }));
  assert.equal(current(done).draft, null);
  const first = resultFor(done);
  assert.equal(first.items[0].revisions[0].note, "窗帘遮挡");
  assert.equal(first.items[1].state, "pending");
  const next = revise(done);
  assert.equal(current(next).draft!.parentId, first.items[0].revisions[0].id);
  const saved = saveDraft(next, job.id, {
    ...current(next).draft!,
    note: "new draft must stay local",
  });
  assert.equal(resultFor(saved).items[0].state, "revising");
  assert.deepEqual(resultFor(saved).items[0].revisions, first.items[0].revisions);
  const contents = JSON.stringify(resultFor(saved));
  for (const secret of [
    "new draft must stay local",
    "past",
    "future",
    "media/",
    "image/jpeg",
    job.media.file,
  ])
    assert.ok(!contents.includes(secret));
  const cancelled = cancelRevision(saved);
  assert.deepEqual(current(cancelled), current(done));
  const corrected = finish(saved);
  const second = resultFor(corrected);
  assert.equal(second.items[0].revisions.length, 2);
  assert.equal(second.items[0].revisions[1].parentId, first.items[0].revisions[0].id);
  assert.deepEqual(second.items[0].revisions[0], first.items[0].revisions[0]);
  assert.equal(first.items[0].revisions.length, 1);
  assert.throws(() => finish(corrected));
});

test("WR1–4 同一草稿的两个独立副本定稿后分别拥有稳定版本号", () => {
  const original = start();
  const copy = structuredClone(original);
  function submit(work: typeof original, note: string) {
    return finish(saveDraft(work, job.id, { ...current(work).draft!, outcome: "partial", note }));
  }
  const left = submit(original, "原电脑");
  const right = submit(copy, "换机后继续");
  const a = resultFor(left).items[0].revisions[0];
  const b = resultFor(right).items[0].revisions[0];
  assert.notEqual(a.id, b.id);
  assert.equal(a.id, resultFor(left).items[0].revisions[0].id);
  assert.equal(b.id, resultFor(right).items[0].revisions[0].id);
  const updated = submit(revise(left), "原电脑修订");
  assert.equal(resultFor(updated).items[0].revisions[1].parentId, a.id);
});

test("WR5/MA4 打开返工后才能记为已看，采纳历史留在来源。重开时中断未决预览", () => {
  const w = start();
  const original = current(w).draft!.drawing.ring;
  const source = {
    assignmentId: "old",
    revisionId: "answer",
    recordId: "record",
    ring: original,
    feedback: "核对短墙",
  };
  const staged = createWork({
    ...m,
    requires: [...m.requires, "feedback"],
    tasks: [{ ...job, source }],
  });
  assert.equal(current(staged).feedbackOpenedAt, undefined);
  const seen = consent(staged);
  assert.ok(current(seen).feedbackOpenedAt);
  const draft = current(seen).draft!;
  assert.deepEqual(draft.drawing.ring, original);
  assert.deepEqual(draft.drawing.previews, []);
  const answer = finish(saveDraft(seen, job.id, { ...draft, outcome: "unable", note: "视线阻挡" }));
  assert.equal(resultFor(answer).items[0].revisions[0].sourceRevisionId, "answer");
  const interrupted = structuredClone(w);
  current(interrupted).draft!.drawing.previews.push({
    id: "can",
    input: original,
    output: original,
    angle: 0,
    actions: ["shown"],
    sequence: 0,
    engine: "test",
    options: {},
  });
  const recovered = reopen(interrupted);
  assert.deepEqual(current(recovered).draft!.drawing.previews[0].actions, ["shown", "interrupted"]);
  assert.deepEqual(current(interrupted).draft!.drawing.previews[0].actions, ["shown"]);
});

test("WR6 单调计时，暂停后跨日、计时回拨与空闲不补造时长", () => {
  const meter = new Timer({ rule: CLOCK, sessions: [] });
  meter.pulse(100, 1000);
  meter.pulse(6100, 7000);
  meter.pulse(16100, 17000);
  meter.pause(63100, 64000);
  const once = meter.snapshot();
  assert.equal(once.sessions[0].activeMs, 31000);
  assert.equal(once.sessions[0].interrupted, false);
  meter.pulse(100000, 86400010);
  meter.pause(101000, 86401010);
  assert.equal(meter.snapshot().sessions[1].activeMs, 1000);
  meter.pulse(102000, 86402010);
  const pending = meter.snapshot();
  assert.equal(pending.sessions.at(-1)!.interrupted, true);
  meter.pause(101000, 86401000);
  assert.equal(meter.snapshot().sessions.at(-1)!.anomaly, true);
  assert.equal(meter.snapshot().sessions.at(-1)!.activeMs, 0);
  assert.equal(once.sessions.length, 1);
});

test("RV2 回件仅报告已动笔的未定稿项，跳过不抹掉已作答证据，空白自动草稿不算作答", () => {
  const result = (next: ReturnType<typeof start>) =>
    resultFor(
      finish(
        saveDraft(next, job2.id, {
          ...current(next).draft!,
          outcome: "partial",
          note: "视线阻挡",
        }),
      ),
    ).items[0];
  const w = start();
  assert.equal(result(select(w, job2.id)).state, "pending");
  assert.equal(result(skip(w)).state, "skipped");
  const noted = saveDraft(w, job.id, { ...current(w).draft!, note: "未提交的说明" });
  const item = result(skip(noted));
  assert.equal(item.state, "draft");
  assert.ok(!JSON.stringify(item).includes("未提交的说明"));
});
