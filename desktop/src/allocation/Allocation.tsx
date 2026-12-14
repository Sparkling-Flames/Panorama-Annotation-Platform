import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Copy, Package, ShieldCheck } from "lucide-react";
import { limits, MiB, type Asset, type IssuePlan, type Row } from "../contracts.ts";
import type { Lang } from "../model.ts";
import { matchesInitialPolicy } from "../project/issue.ts";
import { isReplay, methodOf } from "../project/method.ts";
import { hasExposure } from "../project/rows.ts";
import { methodLabel } from "../review/labels.ts";
import type { Project } from "../project/model.ts";
import { participantCode } from "../validation/fields.ts";
import { Modal, Thumbnail, type Text } from "../ui/common.tsx";
import { initialSpaces, prepareSpaces, SpacePicker, type Selection } from "./SpacePicker.tsx";
import "./allocation.css";

type Props = {
  project: Pick<Project, "assets" | "packages">;
  history: Row[];
  initialIds: string[];
  lang: Lang;
  onClose: () => void;
  onSubmit: (plan: IssuePlan) => void;
};

function size(bytes: number) {
  return bytes < MiB ? Math.ceil(bytes / 1024) + " KiB" : (bytes / MiB).toFixed(1) + " MiB";
}

function inspectHistory(history: Row[], plan: IssuePlan) {
  const selected = new Map(plan.allocations.map((a) => [a.participantId, new Set(a.assetIds)]));
  const matches = history.filter(({ manifest, task }) =>
    selected.get(manifest.participantId)?.has(task.media.id),
  );
  const repeat = matches.some(
    ({ task, manifest }) => !isReplay(manifest) && matchesInitialPolicy(task, plan, manifest),
  );
  // Multi-space packages cover one image; an ordinary package can cover many.
  const exposed = new Set(matches.filter(hasExposure).map((r) => r.manifest.packageId));
  return { matches, repeat, exposed };
}

function historyLabel(row: Row, exposed: Set<string>, t: Text) {
  const n = row.receipts.length;
  if (n) return t("已回传 " + n + " 版", n + " version(s) returned");
  if (hasExposure(row))
    return row.reported === "draft"
      ? t("已报告草稿，已有接触记录", "Draft reported, prior exposure")
      : t("已有接触记录", "Prior exposure");
  if (row.task.space && exposed.has(row.manifest.packageId))
    return t("同组其他空间已有接触记录", "Prior exposure in another space of this group");
  return row.status === "reported"
    ? t("报告未完成，接触未知", "Reported unfinished, exposure unknown")
    : t("已发放，接触未知", "Issued, exposure unknown");
}

export function Allocation({ project, history, initialIds, lang, onClose, onSubmit }: Props) {
  const t: Text = (zh, en) => (lang === "zh" ? zh : en);
  const [spaces, changeSpaces] = useState<Selection>();
  const selection = spaces && prepareSpaces(spaces, t);
  const [codes, setCodes] = useState("");
  const [active, setActive] = useState("");
  const [purpose, setPurpose] = useState<IssuePlan["purpose"]>("trial");
  const [assist, setAssist] = useState(true);
  const [level, setLevel] = useState(true);
  const [depth, setDepth] = useState(false);
  const [target, setTarget] = useState(() => t("相机所在的房间", "The room containing the camera"));
  const [instruction, setInstruction] = useState("");
  const [notice, setNotice] = useState(() =>
    t(
      "本次作答用于房间布局标注与复核。系统记录落点、规整操作、作答版本和活动时间估计。请将导出的 .panoresult 文件交回发放人。",
      "For layout annotation and review. We record points, alignment actions, versions and estimated active time. Return the exported .panoresult file to the organizer.",
    ),
  );
  const [confirmed, setConfirmed] = useState(false);
  const assets = useMemo(() => new Map(project.assets.map((a) => [a.id, a])), [project.assets]);
  const all = Array.from(assets.keys());
  const [base, setBase] = useState(() =>
    initialIds.length ? [...new Set(initialIds)].filter((id) => assets.has(id)) : all,
  );
  const [orders, setOrders] = useState(new Map<string, string[]>());
  const entries = codes
    .split(/[，,、；;\n\r\t]+/)
    .map((c) => c.trim())
    .filter(Boolean);
  const people = [...new Set(entries)];
  const person = people.includes(active) ? active : people[0];
  const order = orders.get(person) ?? base;
  function setMode(kind?: Selection["kind"]) {
    if (kind === spaces?.kind) return;
    setConfirmed(false);
    changeSpaces(kind ? initialSpaces(kind, spaces?.image ?? order[0] ?? all[0], t) : undefined);
    setTarget(
      kind === "doorway"
        ? t("门洞两侧分别闭合", "Outline each room at the doorway")
        : kind === "candidate"
          ? t("分别绘制每个候选范围", "Draw each scope separately")
          : t("相机所在的房间", "The room containing the camera"),
    );
  }
  const plan: IssuePlan = {
    ...(assist && !spaces && depth ? { withDepth: true } : {}),
    ...(assist && !spaces && level ? { level: true } : {}),
    ...(selection?.plan && { spaces: selection.plan }),
    allocations: people.map((participantId) => ({
      participantId,
      assetIds: spaces ? [spaces.image] : (orders.get(participantId) ?? base),
    })),
    purpose,
    assist,
    target: target.trim(),
    instruction: instruction.trim(),
    notice: notice.trim(),
  };
  const { matches, repeat, exposed } = inspectHistory(history, plan);
  const counts = new Map<string, number>();
  const totals = plan.allocations.map(({ assetIds }) =>
    assetIds.reduce((bytes, id) => {
      counts.set(id, (counts.get(id) ?? 0) + 1);
      const a = assets.get(id)!;
      return bytes + a.bytes + (plan.withDepth ? (a.depth?.bytes ?? 0) : 0);
    }, 0),
  );
  const overLimit = plan.allocations.some(
    (a, i) =>
      a.assetIds.length * (plan.withDepth ? 2 : 1) > limits.images ||
      totals[i] > limits.packageBytes,
  );
  const invalidCode = people.some((p) => !participantCode(p));
  const missing = plan.allocations.find((a) => !a.assetIds.length);
  const error =
    (plan.withDepth &&
      [...counts.keys()].some((id) => !assets.get(id)?.depth) &&
      t("深度任务请选择配对 RGB-D 素材", "Depth requires paired RGB-D assets")) ||
    selection?.error ||
    (invalidCode
      ? t("代号过长或含非法字符", "Check code length and characters")
      : missing
        ? t(missing.participantId + " 还没有图片", missing.participantId + " has no images")
        : overLimit
          ? t("单包最多 1,000 张，文件上限 512 MiB", "At most 1,000 images and 512 MiB per package")
          : !plan.target || !plan.notice
            ? t("请填写目标和任务告知", "Enter a target and a notice")
            : repeat
              ? t(
                  "同人同任务已分配，请重发原包或更改分配。",
                  "Already assigned. Resend the original package or change assignments.",
                )
              : "");
  const allow = people.length > 0 && !error && (!matches.length || confirmed);

  function choose(ids: string[]) {
    if (person) setOrders(new Map(orders).set(person, ids));
    else setBase(ids);
    setConfirmed(false);
  }
  function move(i: number, shift: number) {
    const next = [...order];
    [next[i], next[i + shift]] = [next[i + shift], next[i]];
    choose(next);
  }
  const included = new Set(order);
  const list = [...order, ...all.filter((id) => !included.has(id))];
  const names = new Map<string, number>();
  for (const a of project.assets) names.set(a.name, (names.get(a.name) ?? 0) + 1);
  const nameOf = (a: Asset) =>
    names.get(a.name) === 1 ? a.name : a.name + " · " + a.id.slice(0, 8);

  return (
    <Modal
      t={t}
      wide
      title={t("分配任务", "Assign tasks")}
      onClose={onClose}
      footer={
        <>
          <div className="alloc-foot">
            {error ? (
              <span role="alert" className="danger">
                {error}
              </span>
            ) : matches.length ? (
              <label className="check">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                {t("仍给这些人分配同图", "Proceed with repeated images")}
              </label>
            ) : (
              <span>
                {t("将生成 ", "Create ")}
                <b>{people.length}</b>
                {t(" 个个人包", " individual packages")}
              </span>
            )}
          </div>
          <button className="btn" onClick={onClose}>
            {t("取消", "Cancel")}
          </button>
          <button className="btn primary" disabled={!allow} onClick={() => onSubmit(plan)}>
            <Package />
            {t("生成个人任务包", "Create task packages")}
          </button>
        </>
      }
    >
      <div className="alloc-grid" onChange={() => setConfirmed(false)}>
        <section className="alloc-policy">
          <label className="form-field">
            {t("参与者代号", "Participant codes")}
            <textarea
              data-autofocus
              rows={2}
              value={codes}
              className="field"
              placeholder={t("A01, A02   用逗号或换行分隔", "A01, A02   Commas or new lines")}
              onChange={(e) => setCodes(e.target.value)}
            />
          </label>
          {entries.length !== people.length && (
            <span className="hint">{t("重复代号已合并。", "Duplicate codes counted once.")}</span>
          )}
          <div className="space-modes" role="group" aria-label={t("标注空间", "Space mode")}>
            <button aria-pressed={!spaces} onClick={() => setMode()}>
              {t("普通单房", "Single room")}
            </button>
            <button
              aria-pressed={spaces?.kind === "candidate"}
              onClick={() => setMode("candidate")}
            >
              {t("候选范围", "Scopes")}
            </button>
            <button aria-pressed={spaces?.kind === "doorway"} onClick={() => setMode("doorway")}>
              {t("门洞分房", "Doorway")}
            </button>
          </div>
          <div className="alloc-options">
            <span>{t("用途", "Use")}</span>
            <label className="check">
              <input
                type="radio"
                name="purpose"
                checked={purpose === "trial"}
                onChange={() => setPurpose("trial")}
              />
              {t("试标", "Trial")}
            </label>
            <label className="check">
              <input
                type="radio"
                name="purpose"
                checked={purpose === "formal"}
                onChange={() => setPurpose("formal")}
              />
              {t("正式", "Formal")}
            </label>
            <span>{t("空白起画", "Blank start")}</span>
            <label className="check">
              <input
                type="radio"
                name="assist"
                checked={!assist}
                onChange={() => setAssist(false)}
              />
              {t("纯手工", "Manual")}
            </label>
            <label className="check">
              <input type="radio" name="assist" checked={assist} onChange={() => setAssist(true)} />
              {t("可选曼哈顿", "Optional Manhattan")}
            </label>
            {assist && !spaces && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={level}
                  onChange={(e) => setLevel(e.target.checked)}
                />
                {t("整圈后可调层高", "Allow ceiling after fit")}
              </label>
            )}
          </div>
          {assist && !spaces && project.assets.some((a) => a.depth) && (
            <label className="check">
              <input type="checkbox" checked={depth} onChange={(e) => setDepth(e.target.checked)} />
              {t("随包提供深度参考（仅 RGB-D）", "Include depth reference (RGB-D only)")}
            </label>
          )}
          <label className="form-field">
            {t("目标空间", "Target space")}
            <input className="field" value={target} onChange={(e) => setTarget(e.target.value)} />
          </label>
          <label className="form-field">
            {t("标注说明", "Instructions")}
            <textarea
              rows={2}
              className="field"
              value={instruction}
              placeholder={t(
                "选填，可说明遮挡或边界的处理方式",
                "Optional guidance for boundaries or occlusions",
              )}
              onChange={(e) => setInstruction(e.target.value)}
            />
          </label>
          <label className="form-field">
            {t("任务告知", "Assignment notice")}
            <textarea
              rows={4}
              className="field"
              value={notice}
              onChange={(e) => setNotice(e.target.value)}
            />
          </label>
          <span className="hint">
            {t("告知内容变更时自动生成新版本。", "Changing the notice creates a new version.")}
          </span>
        </section>
        <section className="alloc-preview">
          <div className="alloc-title">
            <h3>{spaces ? t("空间定位", "Locate spaces") : t("分配预览", "Preview")}</h3>
            <span className="hint">
              {spaces
                ? t(
                    "本图 " + people.length + " 人 · 每人 " + spaces.targets.length + " 项",
                    people.length + " people · " + spaces.targets.length + " tasks each",
                  )
                : t(
                    "每人一包，点击代号调整图片和顺序",
                    "One file per person. Select a code to edit.",
                  )}
            </span>
          </div>
          {spaces ? (
            <SpacePicker
              key={spaces.kind}
              s={spaces}
              assets={project.assets}
              groups={project.packages.map((m) => m.tasks)}
              nameOf={nameOf}
              t={t}
              change={(next) => {
                changeSpaces(next);
                setConfirmed(false);
              }}
              reuse={(job) => {
                setPurpose(job.purpose);
                setTarget(job.target);
                setAssist(job.assist);
                setLevel(!!job.level);
                setDepth(!!job.depth);
                setInstruction(job.instruction);
              }}
            />
          ) : (
            <>
              <div className="alloc-people">
                {!people.length && (
                  <p>
                    {t(
                      "填写代号后可按人调整，默认分配当前选中的图片。",
                      "Enter codes to assign the selected images to each person.",
                    )}
                  </p>
                )}
                {plan.allocations.map(({ participantId: p, assetIds }, i) => (
                  <button
                    key={p}
                    aria-pressed={p === person}
                    className="alloc-person"
                    aria-label={t("编辑 ", "Edit ") + p}
                    onClick={() => setActive(p)}
                  >
                    <b className="clip" title={p}>
                      {p}
                    </b>
                    <span>
                      {assetIds.length}
                      {t(" 张", " images")} · {size(totals[i])}
                    </span>
                  </button>
                ))}
              </div>
              <div className="alloc-tools">
                <span className="clip" title={person}>
                  {person || t("默认图片", "Defaults")} · {order.length} / {all.length}
                </span>
                <button className="link" onClick={() => choose(all)}>
                  {t("全选", "All")}
                </button>
                <button className="link" onClick={() => choose([])}>
                  {t("清空", "Clear")}
                </button>
                {people.length > 1 && (
                  <button
                    className="link"
                    onClick={() => {
                      setBase(order);
                      setOrders(new Map());
                      setConfirmed(false);
                    }}
                  >
                    <Copy />
                    {t("同序分给所有人", "Apply to all")}
                  </button>
                )}
              </div>
              <div className="alloc-assets">
                {list.map((id, i) => {
                  const a = assets.get(id)!;
                  const name = nameOf(a),
                    selected = included.has(id);
                  return (
                    <div className={"alloc-asset" + (selected ? " selected" : "")} key={id}>
                      <label className="check">
                        <input
                          type="checkbox"
                          aria-label={t("选择 ", "Select ") + name}
                          checked={selected}
                          onChange={() =>
                            choose(selected ? order.filter((v) => v !== id) : [...order, id])
                          }
                        />
                        <span className="alloc-seq">{selected ? i + 1 : "–"}</span>
                        <Thumbnail id={id} />
                        <span className="clip" title={name + " · " + size(a.bytes)}>
                          {name}
                        </span>
                      </label>
                      <span className="alloc-n" aria-label={name + t(" 分配人数", " participants")}>
                        {counts.get(id) ?? 0}
                        {t(" 人", " people")}
                      </span>
                      {selected && (
                        <>
                          <button
                            className="icon-btn"
                            disabled={i === 0}
                            aria-label={t("上移 ", "Move up ") + name}
                            onClick={() => move(i, -1)}
                          >
                            <ArrowUp />
                          </button>
                          <button
                            className="icon-btn"
                            disabled={i === order.length - 1}
                            aria-label={t("下移 ", "Move down ") + name}
                            onClick={() => move(i, 1)}
                          >
                            <ArrowDown />
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
          {!!matches.length && (
            <div className="tip warn alloc-history">
              <strong>{t("同一人已有同图发放记录", "Previous assignments of these images")}</strong>
              {matches.map((row) => {
                const { task, manifest, status, feedbackOpenedAt } = row;
                return (
                  <div key={task.id}>
                    <b>
                      {manifest.participantId} · {nameOf(assets.get(task.media.id)!)}
                    </b>
                    <span>
                      {t("批次 ", "Batch ")}
                      {manifest.batchId.slice(0, 8)} ·{" "}
                      {task.purpose === "trial" ? t("试标", "Trial") : t("正式", "Formal")} ·{" "}
                      {methodLabel(methodOf(row), t)} · {task.space?.label ?? task.target}
                    </span>
                    <span>
                      {historyLabel(row, exposed, t)}
                      {task.source &&
                        (feedbackOpenedAt
                          ? t(" · 已查看反馈", " · Feedback seen")
                          : t(" · 无反馈查看记录", " · No recorded feedback view"))}
                    </span>
                    {status === "disabled" && <span>{t("分配已停用", "Assignment disabled")}</span>}
                  </div>
                );
              })}
            </div>
          )}
          <div className="alloc-reminder">
            <ShieldCheck />
            {t(
              "请确认图片可以外发。把每份 .panotask 单独交给对应人员，已发图片无法远程收回。",
              "Check permission to share the images. Send each .panotask only to its recipient. Shared images cannot be recalled.",
            )}
          </div>
        </section>
      </div>
    </Modal>
  );
}
