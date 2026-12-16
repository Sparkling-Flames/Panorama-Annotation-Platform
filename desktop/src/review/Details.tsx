import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { Receipt, Space } from "../contracts.ts";
import type { Preview, Ring, UV } from "../model.ts";
import { closureText } from "../editor/shared.tsx";
import { edgeName } from "../editor/fitComparison.ts";
import { degrees } from "../geometry/axes.ts";
import type { Row } from "../project/index.ts";
import { isReplay, methodOf } from "../project/method.ts";
import { completionLabel, Modal, type Text } from "../ui/common.tsx";
import { actionName, duration, kind, methodLabel, target, toolHistory } from "./labels.ts";

type Props = {
  record: Receipt;
  row: Row;
  t: Text;
  current: Ring;
  stageTitle: string;
  reason?: string;
  close: () => void;
  inspect: (previewId: string) => void;
};
type Tab = "response" | "points" | "fits";

export function spaceName(space: Space, t: Text) {
  const kind = space.kind === "doorway" ? t("门洞", "Doorway") : t("候选范围", "Candidate");
  return [kind, space.key, space.label].join(" · ");
}

export function Details(props: Props) {
  const { t, current, stageTitle, record, close, inspect } = props;
  const [tab, setTab] = useState<Tab>("response");
  const views = {
    response: t("作答信息", "Response"),
    points: t("端点坐标", "Coordinates"),
    fits: t("规整过程", "Fitting history"),
  };
  return (
    <Modal title={t("答卷详情", "Response details")} onClose={close} t={t} wide>
      <div className="rv-details">
        <nav className="rv-switch">
          {(["response", "points", "fits"] as const).map((name) => (
            <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
              {views[name]}
            </button>
          ))}
        </nav>
        {tab === "response" && <Summary {...props} />}
        {tab === "points" && <Coordinates t={t} current={current} title={stageTitle} />}
        {tab === "fits" && (
          <>
            {record.revision.blockedFits !== undefined && <p>{toolHistory(record.revision, t)}</p>}
            {props.row.task.depth && (
              <p>
                {record.revision.depthViewed
                  ? t("已查看 Stanford 深度", "Viewed Stanford depth")
                  : t("未查看深度", "Depth not viewed")}
              </p>
            )}
            <Timeline t={t} previews={record.revision.previews} inspect={inspect} />
          </>
        )}
      </div>
    </Modal>
  );
}

function Summary({ t, record, row, reason, current, stageTitle }: Props) {
  const { revision: rev } = record;
  const { task, manifest } = row;
  const replay = isReplay(manifest);
  const { sessions } = rev.effort;
  const parts = [
    duration(rev, t),
    ...(sessions.some((s) => s.interrupted) ? [t("有中断", "Interrupted")] : []),
    ...(sessions.some((s) => s.anomaly) ? [t("时钟异常", "Clock anomaly")] : []),
  ];
  return (
    <div className="stack">
      {reason && <p className="tip warn">{reason}</p>}
      {replay && (
        <p className="tip">
          {t(
            "仅供本机回放。转换记录不代表原始发放或本人确认，不能重发或退回修订。",
            "Local replay only. Conversion records do not establish original issue or consent. Resend and feedback are unavailable.",
          )}
        </p>
      )}
      <dl className="rv-grid">
        <dt>{t("参与者", "Participant")}</dt>
        <dd>{manifest.participantId}</dd>
        <dt>{t("作答类型", "Response kind")}</dt>
        <dd>{kind(rev, t)}</dd>
        <dt>{t("任务目标", "Assigned target")}</dt>
        <dd>{task.target}</dd>
        <dt>{rev.report ? t("特殊情况", "Special case") : t("自报目标", "Reported target")}</dt>
        <dd>{target(rev, t, manifest.tasks)}</dd>
        {task.space && (
          <>
            <dt>{t("指定空间", "Space")}</dt>
            <dd>{spaceName(task.space, t)}</dd>
            <dt>{t("定位点", "Anchor")} (u, v)</dt>
            <dd>{coordinate(task.space.anchor)}</dd>
            <dt>{t("空间组", "Space group")}</dt>
            <dd>{task.space.groupId}</dd>
            <dt>{t("虚拟封口", "Virtual closure")}</dt>
            <dd>{stageTitle + " · " + (closureText(current, t) ?? t("未标记", "Unmarked"))}</dd>
          </>
        )}
        <dt>{t("完成程度", "Completion")}</dt>
        <dd>
          {rev.report
            ? t("仅报告，不计入布局共识", "Report only, excluded from consensus")
            : completionLabel(rev.outcome, t)}
        </dd>
        <dt>{t("估计活跃时长", "Est. active time")}</dt>
        <dd>{parts.join(" · ")}</dd>
        <dt>{t("标注方式", "Method")}</dt>
        <dd>{methodLabel(methodOf(row), t)}</dd>
        <dt>{t("任务用途", "Purpose")}</dt>
        <dd>{task.purpose === "trial" ? t("试标", "Trial") : t("正式", "Formal")}</dd>
        <dt>{t("本版展示记录", "Previews shown")}</dt>
        <dd>{rev.previews.length || t("无", "None")}</dd>
        <dt>{t("定稿时间", "Finalized")}</dt>
        <dd>{rev.createdAt}</dd>
        <dt>{replay ? t("回放导入时间", "Replay import") : t("收到时间", "Received")}</dt>
        <dd>{record.receivedAt}</dd>
      </dl>
      {task.instruction && (
        <div className="rv-note">
          <strong>{t("任务说明", "Instructions")}</strong>
          <p>{task.instruction}</p>
        </div>
      )}
      {rev.note && (
        <div className="rv-note">
          <strong>{t("本人说明", "Participant note")}</strong>
          <p>{rev.note}</p>
        </div>
      )}
      {task.source && (
        <div className="rv-note tip">
          <strong>{t("返工反馈", "Rework feedback")}</strong>
          <p>{task.source.feedback}</p>
          <p>
            {record.feedbackOpenedAt
              ? t("首次查看", "First opened") + " · " + record.feedbackOpenedAt
              : t("尚无查看记录", "No opening recorded")}
          </p>
        </div>
      )}
      <dl className="rv-grid rv-ids">
        <dt>{t("项目", "Project")}</dt>
        <dd>{manifest.projectId}</dd>
        <dt>{t("批次", "Batch")}</dt>
        <dd>{manifest.batchId}</dd>
        <dt>{t("任务包", "Package")}</dt>
        <dd>{manifest.packageId}</dd>
        <dt>{t("素材", "Asset")}</dt>
        <dd>{task.media.id}</dd>
        <dt>{t("任务", "Task")}</dt>
        <dd>{task.taskId}</dd>
        <dt>{t("分配", "Assignment")}</dt>
        <dd>{task.id}</dd>
        <dt>{t("回件记录", "Receipt")}</dt>
        <dd>{record.recordId}</dd>
        <dt>{t("答卷版本", "Revision")}</dt>
        <dd>{rev.id}</dd>
        <dt>{t("父版本", "Parent")}</dt>
        <dd>{rev.parentId ?? t("无", "None")}</dd>
        <dt>{t("轮廓", "Outline")}</dt>
        <dd>{rev.ring.id}</dd>
        {task.source && (
          <>
            <dt>{t("原答记录", "Source receipt")}</dt>
            <dd>{task.source.recordId}</dd>
            <dt>{t("原答版本", "Source revision")}</dt>
            <dd>{task.source.revisionId}</dd>
          </>
        )}
        <dt>{t("程序及交互", "App and UI")}</dt>
        <dd>{rev.program + " · " + rev.interaction}</dd>
        <dt>{t("计时规则", "Timing rule")}</dt>
        <dd>{rev.effort.rule}</dd>
      </dl>
    </div>
  );
}

function coordinate(point: UV) {
  return point.u.toFixed(6) + ", " + point.v.toFixed(6);
}

function Coordinates({ t, current, title }: { t: Text; current: Ring; title: string }) {
  const source = {
    click: t("初始点位", "As drawn"),
    manual: t("手动调整", "Manual edit"),
    assist: t("规整", "Fit"),
    consensus: t("集体轮廓", "Consensus"),
  };
  return (
    <div>
      <p className="hint">
        {title +
          " · " +
          t(
            "原图左上角为原点，u 向右、v 向下。仅列本图层保留的点对。拖画时上下端共用起点的横坐标，分点时可分别选定。",
            "Normalized from the top left, u right and v down. Only retained pairs are shown. A drag gives both points the starting u. Two clicks set each u independently.",
          )}
      </p>
      {!current.pairs.length ? (
        <p>{t("此图层没有已画端点。", "No points in this layer.")}</p>
      ) : (
        <table className="rv-table">
          <thead>
            <tr>
              <th>{t("转角", "Corner")}</th>
              <th>{t("端点", "Point")}</th>
              <th>{t("初始点位", "Initial points")} (u, v)</th>
              <th>{title} (u, v)</th>
              <th>{t("输入方式", "Input")}</th>
              <th>{t("本次来源", "Source")}</th>
            </tr>
          </thead>
          <tbody>
            {current.pairs.flatMap((p, i) =>
              (["top", "bottom"] as const).map((side) => (
                <tr key={p[side].id}>
                  <td title={p.id}>{i + 1}</td>
                  <td title={p[side].id}>
                    {side === "top" ? t("上点", "Top") : t("下点", "Bottom")}
                  </td>
                  <td>{coordinate(p[side].original)}</td>
                  <td>{coordinate(p[side])}</td>
                  <td>{p.stroke ? t("拖画", "Drag") : t("分点", "Two clicks")}</td>
                  <td>{source[p[side].source]}</td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Timeline({
  t,
  previews,
  inspect,
}: {
  t: Text;
  previews: Preview[];
  inspect: (id: string) => void;
}) {
  if (!previews.length)
    return (
      <p>
        {t(
          "本版未展示规整建议，没有可回看的建议前稿。",
          "No proposals were shown in this version. No pre-fit view is available.",
        )}
      </p>
    );
  return (
    <div className="rv-timeline">
      {previews.map((p, i) => {
        const edge = (id: string) =>
          edgeName(
            p.input,
            p.input.pairs.findIndex((q) => q.id === id),
          );
        const { method, keep } = p.options;
        const held = p.input.pairs.findIndex((q) => q.id === keep);
        const axis =
          method === "right"
            ? t("单角直角", "Local right angle")
            : p.options.axis
              ? t("基准墙 ", "Reference wall ") + edge(p.options.axis)
              : t("自动方向", "Automatic axes");
        const range = p.options.edges
          ? t("局部 ", "Range ") + p.options.edges.map(edge).join(", ")
          : t("整圈适用墙", "All eligible walls");
        const heading = degrees(p.angle);
        return (
          <article key={p.id}>
            <b>{String(i + 1).padStart(2, "0")}</b>
            <div>
              <strong>{p.actions.map((a) => actionName(a, t)).join(" → ")}</strong>
              <p>
                {[
                  method === "gentle" && t("小幅优先", "Small shifts"),
                  method === "range" && t("手选限幅", "Bounded range"),
                  method === "straighten" && t("整圈拉直", "Straighten room"),
                  p.options.level && t("统一层高 ", "Ceiling ") + p.options.level.height.toFixed(3),
                  held >= 0 && t("保留角 ", "Keep #") + (held + 1),
                  range,
                  axis,
                  heading.toFixed(2) + "° ⊥ " + (heading + 90).toFixed(2) + "°",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <small>{p.engine + " · " + p.id}</small>
            </div>
            <button className="btn small" onClick={() => inspect(p.id)}>
              {t("查看对照", "Compare")}
              <ArrowUpRight />
            </button>
          </article>
        );
      })}
    </div>
  );
}
