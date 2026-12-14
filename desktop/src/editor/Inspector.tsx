import {
  ArrowLeft,
  ArrowRight,
  FlagTriangleRight,
  LockKeyhole,
  LockKeyholeOpen,
  Scissors,
  Trash2,
  Unplug,
  Link,
  CirclePlus,
  MousePointerClick,
  Crosshair,
  Move,
  Keyboard,
} from "lucide-react";
import type { Ring, UV } from "../model.ts";
import { Pixel } from "./Pixel.tsx";
import { hasEdge, isVirtual, protectedPair, type Issue } from "../geometry/index.ts";
import {
  deletePair,
  edgeRef,
  movePair,
  setStart,
  toggleGap,
  toggleLock,
  type Edge,
} from "./editing.ts";
import { edgeName } from "./fitComparison.ts";
import { labels, Tool, type Common } from "./shared.tsx";

type InspectorProps = Common & {
  readOnly: boolean;
  assist: boolean;
  busy: boolean;
  edit: (r: Ring) => void;
  move: (id: string, end: "top" | "bottom", point: UV) => void;
  insert: (e: Edge) => void;
  width: number;
  height: number;
};

export function Issues({
  issues,
  ring,
  lang,
  onSelect,
}: { issues: Issue[]; ring: Ring } & Pick<Common, "lang" | "onSelect">) {
  if (!issues.length) return null;
  return (
    <div className="pe-issues" role="status">
      {issues.map((issue, i) => {
        const indices = issue.ids
          .map((id) => ring.pairs.findIndex((p) => p.id === id) + 1)
          .filter(Boolean);
        const location =
          issue.code === "intersection"
            ? indices.map((n) => edgeName(ring, n - 1)).join(" × ")
            : indices.join("–");
        return (
          <button
            type="button"
            key={i}
            onClick={() => {
              if (indices.length)
                onSelect({ id: issue.ids[0], part: indices.length > 1 ? "wall" : "bottom" });
            }}
          >
            {location && (
              <b>
                {indices.length === 1 ? labels(lang)("角 ", "Corner ") : ""}
                {location} ·{" "}
              </b>
            )}
            {issue[lang]}
          </button>
        );
      })}
    </div>
  );
}

export function Inspector({
  room,
  lang,
  readOnly,
  assist,
  busy,
  onSelect,
  selection,
  edit,
  move,
  insert,
  width,
  height,
}: InspectorProps) {
  const t = labels(lang);
  const { ring } = room;
  const { pairs } = ring;
  const i = pairs.findIndex((p) => p.id === selection?.id);
  const p = pairs[i],
    n = pairs.length;
  const problems = room.issues.filter((q) => q.code !== "count" && q.code !== "open");
  const issueList = <Issues issues={problems} ring={ring} onSelect={onSelect} lang={lang} />;
  if (!selection || !p)
    return (
      <div className="pe-instructions">
        {readOnly ? (
          <strong>{t("查看个人画法", "Inspect a drawing")}</strong>
        ) : (
          <strong>{t("画出房间轮廓", "Draw the room")}</strong>
        )}
        <p>
          <MousePointerClick />
          {readOnly
            ? t("选择墙角，查看上下端点", "Select a corner for its endpoints")
            : t("沿墙逐角向下拖，也可分点上下端", "Drag down each corner or click top and bottom")}
        </p>
        <p>
          <Move />
          {t("Shift 拖动平移，滚轮缩放", "Shift + drag to pan, scroll to zoom")}
        </p>
        {!readOnly && (
          <p>
            <Keyboard />
            {t("选择端点，方向键微调", "Select an endpoint and use arrow keys")}
          </p>
        )}
        {issueList}
      </div>
    );
  const id = p.id;
  const wall = selection.part === "wall";
  const end = selection.part === "top" ? "top" : "bottom";
  const selected = p[end];
  const edge = edgeRef(ring, id);
  const connected = hasEdge(ring, i);
  const virtual = isVirtual(ring, i);
  const boundaryEnd = ring.closure?.from === id || ring.closure?.to === id;
  const lastGap = !connected && n >= 3 && pairs.filter((_, j) => !hasEdge(ring, j)).length === 1;
  const gapLabel = connected
    ? t("断开墙段", "Split wall")
    : lastGap
      ? t("补齐并闭合", "Join & close")
      : t("连接墙段", "Connect");
  const lock = !!p.locked,
    wallLocked = protectedPair(ring, id) && protectedPair(ring, pairs[(i + 1) % n].id);
  const pointLock = boundaryEnd
    ? t("封口端点固定", "Fixed boundary corner")
    : t(lock ? "解锁转角" : "锁定转角", lock ? "Unlock corner" : "Lock corner");
  const wallLock = t(
    wallLocked ? "解锁墙段" : "锁定墙段",
    wallLocked ? "Unlock wall" : "Lock wall",
  );
  const wallName = edgeName(ring, i);
  const source = {
    manual: t("手动调整", "Manual edit"),
    click: p.stroke ? t("拖画竖线", "Stroke") : t("分点标注", "Clicks"),
    assist: t("规整", "Assisted"),
    consensus: t("共识推算", "Derived from consensus"),
  }[selected.source];
  return (
    <div className="pe-inspect-inner">
      <div className="pe-heading">
        <Crosshair className="pe-indicator" />
        <strong>
          {selection.part === "wall"
            ? (virtual ? t("虚拟封口 ", "Opening ") : t("墙段 ", "Wall ")) + wallName
            : t("转角 ", "Corner ") + (i + 1)}
        </strong>
        <span className="pe-grow" />
        {!readOnly && !wall && (
          <>
            {assist && (
              <Tool
                label={pointLock}
                hint={t("规整时固定", "Fixed during alignment")}
                active={lock || boundaryEnd}
                disabled={busy || boundaryEnd}
                onClick={() => edit(toggleLock(ring, [id]))}
              >
                {lock || boundaryEnd ? <LockKeyhole /> : <LockKeyholeOpen />}
              </Tool>
            )}
            <Tool
              label={t("前移一位", "Move earlier")}
              disabled={busy || i === 0}
              onClick={() => edit(movePair(ring, id, -1))}
            >
              <ArrowLeft />
            </Tool>
            <Tool
              label={t("后移一位", "Move later")}
              disabled={busy || i === n - 1}
              onClick={() => edit(movePair(ring, id, 1))}
            >
              <ArrowRight />
            </Tool>
            <Tool
              label={t("设为起点", "Set start")}
              disabled={busy || i === 0 || n < 3}
              onClick={() => edit(setStart(ring, id))}
            >
              <FlagTriangleRight />
            </Tool>
            <Tool
              label={t("删除转角", "Delete corner")}
              hint="Delete"
              kind="pe-danger"
              disabled={busy}
              onClick={() => edit(deletePair(ring, id))}
            >
              <Trash2 />
            </Tool>
          </>
        )}
      </div>
      <div className="pe-location">
        {wall && edge ? (
          <>
            <Tool
              label={
                (virtual ? t("封口起点 ", "Opening start ") : t("墙段起点 ", "Wall start ")) +
                (i + 1)
              }
              disabled={busy}
              onClick={() => onSelect({ id, part: "bottom" })}
            >
              {t("起点 ", "Start ")}
              {i + 1}
            </Tool>
            <ArrowRight />
            <Tool
              label={
                (virtual ? t("封口终点 ", "Opening end ") : t("墙段终点 ", "Wall end ")) +
                (((i + 1) % n) + 1)
              }
              disabled={busy}
              onClick={() => onSelect({ id: edge.second, part: "bottom" })}
            >
              {t("终点 ", "End ")}
              {((i + 1) % n) + 1}
            </Tool>
          </>
        ) : (
          <>
            {(["top", "bottom"] as const).map((part) => {
              const text = part === "top" ? t("上点", "Top") : t("下点", "Bottom");
              return (
                <Tool
                  key={part}
                  label={text}
                  active={selection.part === part}
                  disabled={busy}
                  onClick={() => onSelect({ id, part })}
                >
                  {text}
                </Tool>
              );
            })}
            <span className="pe-grow" />
            <span className="pe-coord" title={t("原图像素坐标", "Image pixels")}>
              {readOnly || busy ? (
                <>
                  {Math.round(selected.u * width)}, {Math.round(selected.v * height)} px
                </>
              ) : (
                <>
                  X{" "}
                  <Pixel
                    label={t("原图 X", "Image X")}
                    value={selected.u}
                    size={width}
                    commit={(u) => move(id, end, { u, v: selected.v })}
                  />{" "}
                  Y{" "}
                  <Pixel
                    label={t("原图 Y", "Image Y")}
                    value={selected.v}
                    size={height}
                    commit={(v) => move(id, end, { u: selected.u, v })}
                  />
                </>
              )}
            </span>
          </>
        )}
      </div>
      {!readOnly && edge && (
        <div className="pe-edge-controls">
          <span>{wallName}</span>
          <Tool label={t("插入转角", "Insert corner")} disabled={busy} onClick={() => insert(edge)}>
            <CirclePlus />
            {t("插入", "Insert")}
          </Tool>
          {!virtual && (
            <Tool label={gapLabel} disabled={busy} onClick={() => edit(toggleGap(ring, id))}>
              {connected ? <Scissors /> : lastGap ? <Link /> : <Unplug />}
              {connected
                ? t("断开", "Split")
                : lastGap
                  ? t("补齐并闭合", "Join & close")
                  : t("连接", "Join")}
            </Tool>
          )}
          {virtual && <span>{t("虚拟封口", "Opening")}</span>}
          {assist && connected && !virtual && (
            <Tool
              label={wallLock}
              disabled={busy}
              active={wallLocked}
              hint={t("规整时固定两端", "Fix both corners during alignment")}
              onClick={() => edit(toggleLock(ring, [id, edge.second]))}
            >
              {wallLocked ? <LockKeyhole /> : <LockKeyholeOpen />}
            </Tool>
          )}
        </div>
      )}
      {(!problems.length || readOnly) && !wall && (
        <p className="pe-caption">
          {source} ·{" "}
          {readOnly
            ? (selected.source === "consensus"
                ? t("推算位置 ", "Estimate ")
                : t("初始点位 ", "Original ")) +
              Math.round(selected.original.u * width) +
              ", " +
              Math.round(selected.original.v * height) +
              " px"
            : t("方向键微调 1 px，Shift 加速到 10 px", "Arrow keys move 1 px, Shift moves 10 px")}
        </p>
      )}
      {issueList}
    </div>
  );
}
