import { useMemo, useState } from "react";
import {
  ArrowLeft,
  BookOpenText,
  Check,
  CircleAlert,
  Clock3,
  CornerUpLeft,
  Eye,
  Layers2,
} from "lucide-react";
import type { Lang, Ring } from "../model.ts";
import type { Receipt, Space } from "../contracts.ts";
import type { Row } from "../project/index.ts";
import { isReplay, methodOf } from "../project/method.ts";
import { Editor } from "../editor/Editor.tsx";
import { closureText, labels } from "../editor/shared.tsx";
import { media } from "../ui/bridge.ts";
import { completionLabel } from "../ui/common.tsx";
import { RecordAction } from "./RecordAction.tsx";
import { decision, duration, methodLabel, receiptLabel, target } from "./labels.ts";
import { Details, spaceName } from "./Details.tsx";
import "./review.css";

type Props = {
  row: Row;
  initialRecordId?: string;
  openedFrom?: "study" | "image";
  companion?: Ring;
  companionSpace?: Space;
  assetName: string;
  lang: Lang;
  onBack: () => void;
  onFeedback: (recordId: string, feedback: string) => void;
  onResolve: (recordId: string, reason: string, done: () => void) => void;
};
type Stage = "final" | "input" | "output";

function backLabel(from: Props["openedFrom"], t: ReturnType<typeof labels>) {
  if (from === "study") return t("返回多人复核", "Back to group review");
  if (from === "image") return t("返回按图对照", "Back to comparison");
  return t("返回项目", "Back to project");
}

// The first clicks are evidence for retained pairs. Their historical ordering
// is unknown, so never infer walls or faces from the current order.
function originalPoints(ring: Ring): Ring {
  return {
    id: ring.id,
    closed: false,
    pairs: ring.pairs.map((p) => ({
      id: p.id,
      gapAfter: true,
      top: { ...p.top, ...p.top.original, source: "click" },
      bottom: { ...p.bottom, ...p.bottom.original, source: "click" },
    })),
  };
}

export function Review(props: Props) {
  const { row, lang, onBack } = props;
  const t = labels(lang);
  const [selected, select] = useState(props.initialRecordId ?? "");
  const record = selected
    ? row.receipts.find((r) => r.recordId === selected)
    : (row.selected ?? row.receipts[0]);
  if (!record)
    return (
      <div className="rv-empty">
        <p>
          {selected
            ? t("未找到所选的答卷版本。", "The selected response version was not found.")
            : t("尚未收到这项分配的答卷。", "No response has been received for this assignment.")}
        </p>
        <button className="btn" onClick={onBack}>
          <ArrowLeft />
          {backLabel(props.openedFrom, t)}
        </button>
      </div>
    );
  return <Response key={record.recordId} {...props} record={record} select={select} />;
}

function Response({
  row,
  companion,
  companionSpace,
  assetName,
  openedFrom,
  lang,
  onBack,
  onFeedback,
  onResolve,
  record,
  select,
}: Props & {
  record: Receipt;
  select: (recordId: string) => void;
}) {
  const t = labels(lang);
  const { task, manifest, receipts } = row;
  const replay = isReplay(manifest);
  const back = backLabel(openedFrom, t);
  const { revision: rev, recordId } = record;
  const { previews } = rev;
  const [stage, setStage] = useState<Stage>("final");
  const [previewId, setPreviewId] = useState(previews[0]?.id);
  const [compare, setCompare] = useState("none");
  const [dialog, setDialog] = useState<"details" | "feedback" | "resolve">();
  const close = () => setDialog(undefined);
  const preview = previews.find((p) => p.id === previewId);
  const primary = stage === "final" || !preview ? rev.ring : preview[stage];
  const clicks = useMemo(() => originalPoints(primary), [primary]);
  const parent = receipts.filter((r) => r.revision.id === rev.parentId);
  const titles = {
    final: t("定稿", "Final"),
    input: t("规整前", "Before"),
    output: t("规整建议", "Proposal"),
  };
  const layers = [
    { value: "none", label: t("不叠加", "None"), ring: undefined },
    { value: "clicks", label: t("原始落点", "Initial points"), ring: clicks },
  ];
  if (stage !== "final") layers.push({ value: "final", label: titles.final, ring: rev.ring });
  if (preview && stage !== "input")
    layers.push({ value: "input", label: titles.input, ring: preview.input });
  if (preview && stage !== "output")
    layers.push({ value: "output", label: titles.output, ring: preview.output });
  if (task.source)
    layers.push({
      value: "source",
      label: t("返工前原答", "Before feedback"),
      ring: task.source.ring,
    });
  for (const r of receipts) {
    if (recordId === r.recordId) continue;
    const label =
      parent.length === 1 && parent[0].recordId === r.recordId
        ? t("上一版", "Parent response")
        : receiptLabel(r, t);
    layers.push({ value: "record-" + r.recordId, label, ring: r.revision.ring });
  }
  const overlay = layers.find((l) => l.value === compare)?.ring;

  function changeStage(next: Stage) {
    setStage(next);
    setCompare(next === "final" ? "none" : next === "input" ? "output" : "input");
  }
  const toolbar = (
    <div className="rv-tools">
      <div className="rv-switch" role="group" aria-label={t("当前图层", "Main layer")}>
        {(["final", "input", "output"] as const).map(
          (s) =>
            (s === "final" || preview) && (
              <button key={s} aria-pressed={stage === s} onClick={() => changeStage(s)}>
                {titles[s]}
              </button>
            ),
        )}
      </div>
      {preview ? (
        <select
          className="rv-select"
          aria-label={t("规整记录", "Proposal history")}
          value={preview.id}
          onChange={(e) => setPreviewId(e.target.value)}
        >
          {previews.map((p, i) => (
            <option key={p.id} value={p.id}>
              {t("第 " + (i + 1) + " 次", "Fit " + (i + 1)) + " · " + decision(p, t)}
            </option>
          ))}
        </select>
      ) : (
        <span className="rv-no-fit clip">
          {task.assist ? t("本版未展示建议", "No proposal shown") : t("规整关闭", "Fitting off")}
        </span>
      )}
      <label className="rv-overlay" data-active={!!overlay}>
        <Layers2 />
        <span>{t("对照", "Overlay")}</span>
        <select
          className="rv-select"
          aria-label={t("对照图层", "Overlay layer")}
          value={compare}
          onChange={(e) => setCompare(e.target.value)}
        >
          {layers.map((l) => (
            <option key={l.value} value={l.value}>
              {l.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
  const conflict = row.status === "conflict";
  const issue = row.reason?.split(" / ")[lang === "zh" ? 0 : 1] ?? row.reason;
  const warning = rev.actual !== "specified" || rev.outcome !== "complete";
  const timing = rev.effort.sessions.some((s) => s.anomaly || s.interrupted);
  const title = task.space
    ? spaceName(task.space, t) + (rev.actual === "specified" ? "" : " · " + target(rev, t))
    : rev.actual === "specified"
      ? task.target
      : target(rev, t);
  const boundary = closureText(primary, t);
  return (
    <section className="rv-root" aria-label={t("个人答卷", "Individual response")}>
      <header className="rv-top">
        <button className="icon-btn" aria-label={back} title={back} onClick={onBack}>
          <ArrowLeft />
        </button>
        <strong className="rv-person clip" title={manifest.participantId}>
          {manifest.participantId}
        </strong>
        <div className="rv-summary">
          <h2 className="clip" title={assetName}>
            {assetName}
          </h2>
          <div className="rv-context">
            {replay && <span>{t("历史回放", "Local replay")}</span>}
            <span className={"clip" + (warning ? " rv-warning" : "")} title={title}>
              {methodLabel(methodOf(row), t)} · {title} · {completionLabel(rev.outcome, t)}
            </span>
            {(boundary || task.space?.kind === "doorway") && (
              <span className={boundary ? "rv-closure" : "rv-warning"}>
                {boundary
                  ? t("虚拟封口 ", "Virtual closure ") + boundary
                  : t("未标门槛", "Threshold missing")}
              </span>
            )}
            <span
              className={timing ? "rv-warning" : ""}
              title={t("估计活跃时长", "Estimated active time")}
            >
              <Clock3 />
              {duration(rev, t)}
              {timing && <CircleAlert />}
            </span>
          </div>
        </div>
        {issue && (
          <span className="rv-indicator" title={issue}>
            <CircleAlert />
            {conflict ? t("待核对", "Conflict") : t("已停用", "Disabled")}
          </span>
        )}
        <label className="rv-versions">
          <Eye />
          <select
            className="rv-select"
            aria-label={t("答卷版本", "Response version")}
            value={recordId}
            disabled={!!openedFrom}
            onChange={(e) => select(e.target.value)}
          >
            {receipts.map((r) => (
              <option key={r.recordId} value={r.recordId}>
                {r.recordId === row.selected?.recordId ? "✓ " : ""}
                {receiptLabel(r, t)}
              </option>
            ))}
          </select>
        </label>
        <button className="btn" onClick={() => setDialog("details")}>
          <BookOpenText />
          {t("答卷详情", "Response details")}
        </button>
        {!openedFrom && !replay && row.status === "received" && (
          <button className="btn primary" onClick={() => setDialog("feedback")}>
            <CornerUpLeft />
            {t("退回修订", "Send feedback")}
          </button>
        )}
        {!openedFrom && conflict && (
          <button className="btn primary" onClick={() => setDialog("resolve")}>
            <Check />
            {t("选用此稿", "Choose record")}
          </button>
        )}
      </header>
      <Editor
        readOnly
        readOnlyToolbar={toolbar}
        readOnlyFit={stage === "final" ? undefined : preview}
        space={task.space}
        companion={companion}
        companionSpace={companionSpace}
        assist={false}
        lang={lang}
        src={media(task.media.id)}
        width={task.media.width}
        height={task.media.height}
        value={{ ring: primary, past: [], future: [], previews: [], sequence: 0 }}
        overlay={overlay}
        onChange={() => {}}
      />
      {dialog === "details" ? (
        <Details
          t={t}
          record={record}
          row={row}
          reason={issue}
          current={primary}
          stageTitle={titles[stage]}
          close={close}
          inspect={(id) => {
            setPreviewId(id);
            changeStage("output");
            close();
          }}
        />
      ) : dialog ? (
        <RecordAction
          t={t}
          kind={dialog}
          who={manifest.participantId + " · " + receiptLabel(record, t)}
          onClose={close}
          onSubmit={(message) =>
            dialog === "feedback"
              ? onFeedback(recordId, message)
              : onResolve(recordId, message, close)
          }
        />
      ) : null}
    </section>
  );
}
