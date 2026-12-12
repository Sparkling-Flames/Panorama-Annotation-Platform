import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Users, X } from "lucide-react";
import type { Asset, Row } from "../contracts.ts";
import type { Lang } from "../model.ts";
import { selectTeam } from "../consensus/selection.ts";
import { referenceRing, type Project, type GroundTruth } from "../project/model.ts";
import { FULL } from "../editor/viewport.ts";
import { media } from "../ui/bridge.ts";
import { Overlay, type Text } from "../ui/common.tsx";
import { methodOptions, receiptLabel, toolHistory } from "../review/labels.ts";
import { methodOf, methodsByTask } from "../project/method.ts";
import { targetLabel } from "../spaces.ts";
import { outline, Panorama, ZoomControls, type Outline } from "./OverlayView.tsx";
import { currentFilter, useComparison } from "./useComparison.ts";
import "./imageCompare.css";

type Props = {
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
};

function Plan({ layers, t }: { layers: Outline[]; t: Text }) {
  const points = layers.flatMap((l) => l.room.points).filter((p) => p !== null);
  const xs = [0, ...points.map((p) => p.x)],
    zs = [0, ...points.map((p) => p.z)];
  const x = Math.min(...xs),
    z = Math.min(...zs);
  const w = Math.max(...xs) - x || 1,
    h = Math.max(...zs) - z || 1;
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
}: Props) {
  const imageRows = useMemo(
    () => rows.filter((r) => r.task.media.id === asset.id),
    [rows, asset.id],
  );
  const tasks = useMemo(() => {
    const methods = methodsByTask(imageRows);
    const jobs = new Map(
      imageRows.filter((r) => !r.task.source).map((r) => [r.task.taskId, r.task]),
    );
    return [...jobs.values()]
      .map((job) => {
        const filter = currentFilter(reviews, job);
        const n = jobs.size > 1 ? selectTeam(imageRows, job.taskId, filter).N : 0;
        return { ...job, filter, n, method: methods.get(job.taskId)! };
      })
      .sort((a, b) => b.n - a.n);
  }, [imageRows, reviews]);
  const [taskId, choose] = useState(tasks[0]?.taskId ?? "");
  const job = tasks.find((j) => j.taskId === taskId);
  const { value: c, error } = useComparison(taskId, job?.filter ?? {});
  const [record, pick] = useState("");
  const [method, setMethod] = useState("");
  const labels = methodOptions(t);
  const [showGT, toggleGT] = useState(true);
  const [showGroup, toggleGroup] = useState(true);
  const [view, setView] = useState(FULL);
  const answers = useMemo(
    () =>
      imageRows
        .flatMap((r) =>
          r.receipts.map((receipt) => ({
            person: r.manifest.participantId,
            method: methodOf(r),
            task: r.task,
            receipt,
          })),
        )
        .sort((a, b) => a.person.localeCompare(b.person)),
    [imageRows],
  );
  const visible = answers.filter((a) => !method || a.method === method);
  const current = visible.find((a) => a.receipt.recordId === record);
  const included = new Set(c?.inputs.map((i) => i.recordId));
  const layers = useMemo(() => {
    const result: Outline[] = [];
    if (showGroup && c?.ring) result.push({ ...outline(c.ring), layer: "consensus" });
    if (showGT && gt) result.push({ ...outline(referenceRing(gt)), layer: "gt" });
    if (current) result.push({ ...outline(current.receipt.revision.ring), layer: "person" });
    return result;
  }, [c, showGroup, gt, showGT, current?.receipt]);
  const close = () => navigate();
  const groupState =
    error ||
    (!job
      ? t("尚未分配", "Unassigned")
      : !c
        ? t("计算中…", "Computing…")
        : c.ring
          ? t(c.N + " 人纳入", c.N + " included")
          : c.N < 3
            ? t("不足 3 人", "Fewer than 3")
            : c.issues[0]?.[lang] || t("未成环", "No valid ring"));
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
              onChange={(e) => {
                choose(e.target.value);
                pick("");
              }}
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
              aria-label={t("共识结果", "Consensus")}
              title={groupState}
              disabled={!c?.ring}
              aria-pressed={!!c?.ring && showGroup}
              onClick={() => toggleGroup(!showGroup)}
            >
              {t("共识结果", "Consensus")} <small className="clip">{groupState}</small>
            </button>
            {current && (
              <button aria-pressed="true" data-layer="person" onClick={() => pick("")}>
                <b className="clip">{current.person}</b>
                <X />
              </button>
            )}
            <span className="em-spacer" />
            <ZoomControls view={view} setView={setView} t={t} />
          </div>
          <Panorama src={media(asset.id)} view={view} setView={setView} layers={layers} t={t} />
          <footer>
            <span>
              {current && c && !included.has(record)
                ? t(
                    "该份标注未参与当前共识，仅供对照",
                    "This response is outside the current consensus.",
                  )
                : t(
                    "点击图层切换，滚轮缩放，拖动平移",
                    "Toggle layers · Scroll to zoom · Drag to pan",
                  )}
            </span>
            {gt && (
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
              pick("");
            }}
          >
            <option value="">
              {t("全部标注方式", "All methods")} · {answers.length}
            </option>
            {Object.entries(labels).map(([key, label]) => {
              const n = answers.filter((a) => a.method === key).length;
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
            {visible.map(({ receipt, person, task, method }) => {
              const { recordId: id, revision: rev } = receipt;
              const name = receiptLabel(receipt, t);
              return (
                <button
                  aria-label={t("查看标注 ", "View response ") + person}
                  key={id}
                  aria-pressed={record === id}
                  title={name + " · " + targetLabel(task) + " · " + id}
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
                    {method === "tools" ? toolHistory(rev.previews, t) + " · " : ""}
                    {name}
                    {task.taskId !== taskId && " · " + targetLabel(task)}
                  </small>
                  <small>
                    {rev.outcome === "unable"
                      ? t("无法绘制", "Unable")
                      : rev.outcome === "partial"
                        ? t("部分", "Partial")
                        : !c
                          ? ""
                          : included.has(id)
                            ? t("纳入", "Included")
                            : t("未纳入", "Excluded")}
                  </small>
                </button>
              );
            })}
          </div>
        </aside>
      </section>
    </Overlay>
  );
}
