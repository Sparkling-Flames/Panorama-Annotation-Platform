import { useMemo, useState } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, Users, X } from "lucide-react";
import type { Asset, Revision, Row } from "../contracts.ts";
import type { Lang } from "../model.ts";
import type { Comparison } from "../consensus/types.ts";
import { referenceRing, type Project, type GroundTruth } from "../project/model.ts";
import { FULL, planRange } from "../editor/viewport.ts";
import { PhotoPeek } from "../editor/shared.tsx";
import { media } from "../ui/bridge.ts";
import { Overlay, type Text } from "../ui/common.tsx";
import * as review from "../review/labels.ts";
import { methodOf } from "../project/method.ts";
import { targetLabel } from "../spaces.ts";
import { outline, Panorama, ZoomControls, type Outline } from "./OverlayView.tsx";
import { imageTargets, peerFilter } from "../project/targets.ts";
import { useComparison } from "./useComparison.ts";
import "./imageCompare.css";

type Props = {
  initial?: { taskId: string; recordId?: string };
  asset: Asset;
  rows: Row[];
  gt?: GroundTruth;
  reviews?: Project["reviews"];
  t: Text;
  lang: Lang;
  index: number;
  count: number;
  navigate: (i?: number) => void;
  study: (taskId: string) => void;
  inspect: (row: Row, recordId: string) => void;
};

function participation(c: Comparison, row: Row, id: string, t: Text) {
  const vote = c.inputs.find((v) => v.assignmentId === row.task.id);
  if (vote)
    return vote.recordId === id
      ? t("已纳入 · 独立首稿", "Included · independent first submission")
      : t("未纳入 · 同一分配的首稿已纳入", "Excluded · the first submission is included");
  const item = c.excluded.find((v) => v.assignmentId === row.task.id);
  if (!item) return t("未参与此任务", "Outside this task");
  if (item.recordId && item.recordId !== id)
    return t(
      "未纳入 · 该版本并非选用分支的首稿",
      "Excluded · not the chosen branch’s first submission",
    );
  const method = methodOf(row);
  if (item.code === "condition" && method === "oos")
    return t("未纳入 · OOS 单独保留", "Excluded · OOS kept separate");
  if (item.code === "condition" && method === "unknown")
    return t("未纳入 · 历史标注方式未明", "Excluded · unknown historical method");
  return t("未纳入 · ", "Excluded · ") + review.reasonLabel(item.reason, t);
}

function Plan({ layers, t }: { layers: Outline[]; t: Text }) {
  const points = layers.flatMap((l) => l.room.points).filter((p) => p !== null);
  const { min: x, span: w } = planRange(points.map((p) => p.x));
  const { min: z, span: h } = planRange(points.map((p) => p.z));
  const pad = Math.max(w, h) * 0.1;
  return (
    <svg
      className="ic-plan"
      aria-label={t("俯视对照", "Plan comparison")}
      viewBox={[x - pad, z - pad, w + 2 * pad, h + 2 * pad].join(" ")}
    >
      {layers.map(({ layer, room }) => (
        <g key={layer} data-layer={layer}>
          {room.walls.map(({ a, b, id }) => (
            <line key={id} x1={a.x} y1={a.z} x2={b.x} y2={b.z} />
          ))}
          {room.closure && (
            <line
              strokeDasharray="2 4"
              x1={room.closure.a.x}
              y1={room.closure.a.z}
              x2={room.closure.b.x}
              y2={room.closure.b.z}
            />
          )}
        </g>
      ))}
      <circle r={pad * 0.22} fill="white" />
    </svg>
  );
}

export function ImageCompare({
  initial,
  asset,
  rows,
  gt,
  reviews,
  t,
  lang,
  index,
  count,
  navigate,
  study,
  inspect,
}: Props) {
  const imageRows = useMemo(
    () => rows.filter((r) => r.task.media.id === asset.id),
    [rows, asset.id],
  );
  const tasks = useMemo(() => imageTargets(imageRows, reviews), [imageRows, reviews]);
  const [taskId, choose] = useState(initial?.taskId ?? tasks[0]?.taskId ?? "");
  const job = tasks.find((j) => j.taskId === taskId);
  const { value: c, error } = useComparison(taskId, job?.filter ?? {});
  const [record, pick] = useState(initial?.recordId ?? "");
  const [withoutMe, setWithoutMe] = useState(!!initial?.recordId);
  const [method, setMethod] = useState("");
  const labels = review.methodOptions(t);
  const [showGT, toggleGT] = useState(!initial?.recordId);
  const [showGroup, toggleGroup] = useState(true);
  const [view, setView] = useState(FULL);
  const { answers, byMethod } = useMemo(() => {
    const answers = imageRows
      .flatMap((row) => {
        const person = row.manifest.participantId;
        const method = methodOf(row);
        return row.receipts.map((receipt) => ({ row, person, method, receipt }));
      })
      .sort((a, b) => a.person.localeCompare(b.person));
    return { answers, byMethod: Map.groupBy(answers, (a): string => a.method) };
  }, [imageRows]);
  const visible = method ? (byMethod.get(method) ?? []) : answers;
  const current = visible.find((a) => a.receipt.recordId === record);
  const decision = c?.filter.targets?.[record];
  const classified = decision && tasks.find((j) => j.taskId === decision);
  const included = new Set(c?.inputs.map((i) => i.recordId));
  const member = included.has(record);
  const eligible = !!c && c.N > c.algorithm.minimumPeople && member;
  const peerMode = eligible && withoutMe;
  const filter = useMemo(() => (peerMode && c ? peerFilter(c, record) : {}), [peerMode, c, record]);
  const peers = useComparison(peerMode ? taskId : "", filter);
  const displayed = peerMode ? peers.value : c;
  function membership(id: string, outcome: Revision["outcome"]) {
    if (outcome === "unable") return t("无法绘制", "Unable");
    if (outcome === "partial") return t("部分", "Partial");
    if (!c) return "";
    if (peerMode && id === record) return t("已排除本人", "Self excluded");
    return included.has(id) ? t("纳入", "Included") : t("未纳入", "Excluded");
  }
  const layers = useMemo(() => {
    const result: Outline[] = [];
    if (showGroup && displayed?.ring)
      result.push({ ...outline(displayed.ring), layer: "consensus" });
    if (showGT && gt) result.push({ ...outline(referenceRing(gt)), layer: "gt" });
    if (current) result.push({ ...outline(current.receipt.revision.ring), layer: "person" });
    return result;
  }, [displayed, showGroup, gt, showGT, current?.receipt]);
  const close = () => navigate();
  const groupState =
    (peerMode ? peers.error : error) ||
    (!job
      ? t("尚未分配", "Unassigned")
      : !displayed
        ? t("计算中…", "Computing…")
        : displayed.ring
          ? t(displayed.N + " 人纳入", displayed.N + " included")
          : displayed.N < 3
            ? t("不足 3 人", "Fewer than 3")
            : displayed.issues[0]?.[lang] || t("未成环", "No valid ring"));
  return (
    <Overlay title={t("按图对照", "Compare layouts")} onClose={close}>
      <section className="ic">
        <header>
          <button
            className="icon-btn"
            aria-label={t("上一张", "Previous")}
            disabled={index === 0}
            onClick={() => navigate(index - 1)}
          >
            <ChevronLeft />
          </button>
          <span>
            {index + 1} / {count}
          </span>
          <button
            className="icon-btn"
            aria-label={t("下一张", "Next")}
            disabled={index + 1 === count}
            onClick={() => navigate(index + 1)}
          >
            <ChevronRight />
          </button>
          <strong className="clip" title={asset.name}>
            {asset.name}
          </strong>
          {job && (
            <select
              className="field"
              aria-label={t("共识任务", "Consensus task")}
              value={taskId}
              onChange={(e) => choose(e.target.value)}
            >
              {tasks.map((j) => (
                <option key={j.taskId} value={j.taskId}>
                  {labels[j.method]} · {targetLabel(j)} ·{" "}
                  {j.purpose === "trial" ? t("试标", "Trial") : t("正式", "Formal")} ·{" "}
                  {tasks.length > 1 && j.n + t(" 人 · ", " people · ")}
                  {j.taskId.slice(0, 5)}
                </option>
              ))}
            </select>
          )}
          {job && (
            <button className="btn primary" onClick={() => study(taskId)}>
              <Users />
              {t("多人复核", "Group review")}
            </button>
          )}
          <button className="icon-btn" onClick={close} aria-label={t("关闭", "Close")}>
            <X />
          </button>
        </header>
        <div className="ic-main">
          <div className="ic-bar">
            <button
              data-layer="gt"
              aria-label={t("原始 GT", "Original GT")}
              title={gt?.source}
              disabled={!gt}
              aria-pressed={!!gt && showGT}
              onClick={() => toggleGT(!showGT)}
            >
              {t("原始 GT", "Original GT")}{" "}
              <small>
                {gt ? gt.corners.length + t(" 角", " corners") : t("未导入", "Missing")}
              </small>
            </button>
            <button
              data-layer="consensus"
              aria-label={peerMode ? t("同伴共识", "Peer consensus") : t("共识结果", "Consensus")}
              title={groupState}
              disabled={!displayed?.ring}
              aria-pressed={!!displayed?.ring && showGroup}
              onClick={() => toggleGroup(!showGroup)}
            >
              {peerMode ? t("同伴共识", "Peer consensus") : t("共识结果", "Consensus")}{" "}
              <small className="clip">{groupState}</small>
            </button>
            {eligible && (
              <button
                aria-pressed={peerMode}
                onClick={() => {
                  setWithoutMe(!peerMode);
                  toggleGroup(true);
                }}
              >
                {t("排除本人", "Exclude self")}
              </button>
            )}
            {current && (
              <button aria-pressed="true" data-layer="person" onClick={() => pick("")}>
                <b className="clip">{current.person}</b>
                <X />
              </button>
            )}
            <span className="em-spacer" />
            <PhotoPeek t={t} />
            <ZoomControls view={view} setView={setView} t={t} />
          </div>
          <Panorama src={media(asset.id)} view={view} setView={setView} layers={layers} t={t} />
          <footer>
            {current ? (
              <>
                <span className="ic-reason">
                  <b>{current.person}</b>
                  {c && (
                    <span>
                      {peerMode
                        ? t(
                            "仅用其余首稿重算 · 全组仍为 " + c.N + " 人",
                            "Peer comparison · full group " + c.N,
                          )
                        : member && !eligible && withoutMe
                          ? t("同伴不足 3 人 · 仅看全组", "Fewer than 3 peers · full group only")
                          : participation(c, current.row, record, t)}
                    </span>
                  )}
                  <span className="ic-target">
                    {targetLabel(current.row.task)} ·{" "}
                    {review.target(current.receipt.revision, t, current.row.manifest.tasks)}
                  </span>
                  {decision && (
                    <span>
                      {t("专家分类 · ", "Expert classification · ")}
                      {classified
                        ? targetLabel(classified)
                        : decision === "unsuitable"
                          ? t("不适用", "Unsuitable")
                          : t("未分类", "Unclassified")}
                    </span>
                  )}
                </span>
                <button className="btn small" onClick={() => inspect(current.row, record)}>
                  {t("查看原答", "Open response")} <ArrowUpRight />
                </button>
              </>
            ) : (
              <span>
                {t(
                  "点击图层切换，滚轮缩放，拖动平移",
                  "Toggle layers · Scroll to zoom · Drag to pan",
                )}
              </span>
            )}
            {!current && gt && (
              <span className="clip" title={gt.source}>
                {t("图片级 GT", "Image GT")} · {gt.source}
              </span>
            )}
          </footer>
        </div>
        <aside>
          <Plan layers={layers} t={t} />
          <h3>
            {t("个人标注", "Responses")}
            <span>
              {new Set(visible.map((a) => a.person)).size}
              {t(" 人", " people")} · {visible.length}
              {t(" 份", " records")}
            </span>
          </h3>
          <select
            className="field"
            aria-label={t("筛选个人标注方式", "Filter responses by method")}
            value={method}
            onChange={(e) => {
              setMethod(e.target.value);
              if (e.target.value && e.target.value !== current?.method) pick("");
            }}
          >
            <option value="">
              {t("全部标注方式", "All methods")} · {answers.length}
            </option>
            {Object.entries(labels).map(([key, label]) => {
              const n = byMethod.get(key)?.length ?? 0;
              if (!n && (key === "unknown" || key === "oos")) return null;
              return (
                <option key={key} value={key}>
                  {label} · {n}
                </option>
              );
            })}
          </select>
          <div className="ic-list">
            {!visible.length && <p>{t("暂无回件", "No responses")}</p>}
            {visible.map(({ row, receipt, person, method }) => {
              const { recordId: id, revision: rev } = receipt;
              const version =
                row.receipts.length > 1 ? review.receiptLabel(receipt, t) : review.kind(rev, t);
              const name = version + " · " + targetLabel(row.task);
              return (
                <button
                  aria-label={t("查看标注 ", "View response ") + person}
                  key={id}
                  aria-pressed={record === id}
                  title={name + " · " + id}
                  onClick={() => pick(id === record ? "" : id)}
                >
                  <div className="ic-name">
                    <b className="clip">{person}</b>
                    <small>{labels[method]}</small>
                  </div>
                  <span>
                    {rev.ring.pairs.length}
                    {t(" 角", " corners")}
                  </span>
                  <small className="clip">
                    {method === "tools" ? review.toolHistory(rev.previews, t) + " · " : ""}
                    {name}
                  </small>
                  <small>{membership(id, rev.outcome)}</small>
                </button>
              );
            })}
          </div>
        </aside>
      </section>
    </Overlay>
  );
}
