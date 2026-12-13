import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  Box,
  Check,
  Layers,
  LockKeyhole,
  Maximize2,
  Minimize2,
  Unlink,
  ZoomIn,
} from "lucide-react";
import type { Lang, Ring, UV, Preview } from "../model.ts";
import { isVirtual, protectedPair, imageShift } from "../geometry/index.ts";
import type { Selection } from "./editing.ts";
import { evidenceLabel, labels, Tool, type Common } from "./shared.tsx";
import { Loupe } from "./Panorama.tsx";
import { Plan } from "./Plan.tsx";
import { surfaces, thresholdDifference } from "./projections.ts";
import { ModelPane } from "./ModelPane.tsx";

type StripProps = {
  lang: Lang;
  ring: Ring;
  selection: Selection | null;
  busy: boolean;
  select: (s: Selection) => void;
  reorder?: (id: string, to: number) => void;
  fit?: Preview;
  applied: boolean;
  width: number;
};

export function CornerStrip({
  lang,
  ring,
  selection,
  busy,
  select,
  reorder,
  fit,
  applied,
  width,
}: StripProps) {
  const t = labels(lang);
  const { pairs } = ring;
  const n = pairs.length;
  const gaps = pairs.filter((p, i) => p.gapAfter && i < n - 1).length;
  const strip = useRef<HTMLDivElement>(null);
  const selected = pairs.findIndex((p) => p.id === selection?.id);
  const shifts = fit?.input.pairs.map((p, i) => imageShift(p, fit.output.pairs[i], width));
  const count = shifts?.filter(Boolean).length;
  const [target, setTarget] = useState<number>();
  const draggable = !!reorder && n > 1;
  useEffect(() => {
    const el = strip.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (el) el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selection?.id, selected]);

  return (
    <div className="pe-ribbon">
      <strong>
        {t("墙角", "Corners")} <b>{n}</b>
      </strong>
      <div
        className="pe-strip"
        ref={strip}
        onWheel={(e) => {
          e.currentTarget.scrollLeft += e.deltaY;
        }}
      >
        {pairs.map((p, i) => (
          <div
            key={p.id}
            className={p.gapAfter ? "pe-break" : isVirtual(ring, i) ? "pe-threshold" : ""}
            draggable={draggable}
            data-drop={target === i || undefined}
            onDragStart={(e) => {
              e.dataTransfer.setData("application/x-panopair", p.id);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => {
              if (!draggable || !e.dataTransfer.types.includes("application/x-panopair")) return;
              e.preventDefault();
              setTarget(i);
            }}
            onDragEnd={() => setTarget(undefined)}
            onDrop={(e) => {
              e.preventDefault();
              setTarget(undefined);
              const id = e.dataTransfer.getData("application/x-panopair");
              if (pairs.some((p) => p.id === id)) reorder?.(id, i);
            }}
          >
            <Tool
              label={t("选择第 " + (i + 1) + " 个角", "Select corner " + (i + 1))}
              kind={shifts?.[i] ? "pe-shifted" : ""}
              hint={
                shifts?.[i]
                  ? shifts[i].toFixed(2) + " px"
                  : draggable
                    ? t("拖动改序", "Drag to reorder")
                    : undefined
              }
              disabled={busy}
              active={selection?.id === p.id}
              onClick={() => select({ id: p.id, part: "bottom" })}
            >
              {i + 1}
              {protectedPair(ring, p.id) && <LockKeyhole />}
            </Tool>
            {p.gapAfter && i < n - 1 && <Unlink />}
          </div>
        ))}
      </div>
      {count ? (
        <span className="pe-changed" role="status">
          {applied ? t("已采用", "Applied") : t("预览", "Preview")}
          {" · " + count + t(" 个角移动", " moved")}
        </span>
      ) : null}
      {draggable && (
        <label className="pe-reorder">
          {t("拖动改序", "Drag to reorder")}
          {selection && selected >= 0 && (
            <>
              {t(" · 移到第", " · Move to")}
              <select
                aria-label={t("移到第几位", "Move to position")}
                value={selected + 1}
                onChange={(e) => reorder(selection.id, Number(e.target.value) - 1)}
              >
                {pairs.map((p, i) => (
                  <option key={p.id} value={i + 1}>
                    {i + 1}
                  </option>
                ))}
              </select>
              {t("位", "")}
            </>
          )}
        </label>
      )}
      <span className={"pe-count" + (ring.closed ? " pe-closed" : "")}>
        {ring.closed && <Check />}
        {ring.closed
          ? t("已闭合", "Closed")
          : gaps
            ? t(gaps + " 处缺口", gaps + " gaps")
            : t("开放", "Open")}
      </span>
    </div>
  );
}

type PreviewProps = Common & {
  width: number;
  add: boolean;
  readOnly: boolean;
  expanded: boolean;
  setExpanded: (e: boolean) => void;
  axis?: number;
  bearing?: number;
  adopted?: Preview;
  follow: RefObject<((point: UV) => void) | null>;
  lockedU?: number;
  point: UV;
  fallback: UV;
  onPick: (uv: UV) => void;
};

export function PreviewPane({
  width,
  add,
  readOnly,
  expanded,
  setExpanded,
  axis,
  bearing,
  adopted,
  follow,
  lockedU,
  point,
  fallback,
  onPick,
  ...common
}: PreviewProps) {
  const t = labels(common.lang);
  const [tab, setTab] = useState<"plan" | "model" | "loupe">("plan");
  const [openedModel, setOpenedModel] = useState(false);
  const replay = useMemo(
    () =>
      openedModel && adopted
        ? {
            room: surfaces(adopted.input),
            proposal: surfaces(adopted.output, adopted),
          }
        : undefined,
    [openedModel, adopted],
  );
  const [aligned, setAligned] = useState(true);
  const [hover, setHover] = useState<UV>();
  const cursor = hover ?? fallback;
  const otherEvidence = common.companion?.ring.closure?.evidence;
  const difference =
    common.companion && tab !== "loupe" && thresholdDifference(common.room, common.companion);

  // Pointer coordinates update only the magnifier. Other views keep their camera.
  useEffect(() => {
    if (tab === "loupe") follow.current = setHover;
    return () => {
      follow.current = null;
    };
  }, [tab, follow]);
  const caption =
    tab === "loupe"
      ? readOnly
        ? t("选择端点查看细节", "Select an endpoint for details")
        : add
          ? lockedU === undefined
            ? t("移动鼠标查看局部细节", "Move over the panorama for detail")
            : t("已锁定 X · 点击确定墙脚高度", "X locked · click to set the floor height")
          : t("点击微调选中端点", "Click to refine the selected point")
      : t("地面水平 · 墙高由端点推算 · 相机高为 1", "Level floor · estimated heights · camera = 1");

  return (
    <div className="pe-preview">
      <div className="pe-tabs">
        <Tool label={t("俯视图", "Plan")} active={tab === "plan"} onClick={() => setTab("plan")}>
          <Layers />
          {t("俯视", "Plan")}
        </Tool>
        <Tool
          label={t("三维", "3D")}
          active={tab === "model"}
          onClick={() => {
            setTab("model");
            setOpenedModel(true);
          }}
        >
          <Box />
          3D
        </Tool>
        <Tool
          label={t("局部放大", "Magnifier")}
          active={tab === "loupe"}
          onClick={() => setTab("loupe")}
        >
          <ZoomIn />
          {t("局部", "Detail")}
        </Tool>
        <span className="pe-grow" />
        <Tool
          label={expanded ? t("恢复布局", "Restore layout") : t("扩大预览", "Expand view")}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </Tool>
      </div>
      <div className="pe-views">
        {tab === "plan" && <Plan {...common} axis={axis} bearing={aligned ? bearing : undefined} />}
        {openedModel && (
          <div className="pe-three-slot" hidden={tab !== "model"}>
            <ModelPane {...common} {...replay} readOnly={readOnly} />
          </div>
        )}
        {tab === "loupe" && (
          <Loupe
            {...common}
            point={add ? { u: lockedU ?? cursor.u, v: cursor.v } : point}
            locked={lockedU !== undefined}
            scale={Math.max(960, width * 3)}
            onPick={onPick}
          />
        )}
      </div>
      <div className="pe-assumption">
        {common.companion && tab !== "loupe" ? (
          <span className="pe-room-key">
            <b>● {common.anchors?.[0]?.key ?? t("本侧", "Current")}</b>
            <b>
              ■ {common.anchors?.[1]?.key ?? t("另一侧", "Other")} ·{" "}
              {otherEvidence ? evidenceLabel(otherEvidence, t) : t("未定位", "Unmarked")}
            </b>
            {t("同一相机 · 虚线为封口", "Shared view · dashed openings")}
          </span>
        ) : tab === "plan" && bearing !== undefined ? (
          <>
            {aligned ? t("俯视已按主轴摆正", "Aligned to axes") : t("相机方向", "Camera view")}
            <button type="button" onClick={() => setAligned(!aligned)}>
              {aligned ? t("切回相机方向", "Use camera view") : t("按主轴摆正", "Align to axes")}
            </button>
          </>
        ) : (
          caption
        )}
        {difference && (
          <span
            className="pe-opening-diff"
            title={t(
              "俯视图中两条封口的方向差和中点距离。此距离不能代表墙厚。",
              "Top view of the two openings. Midpoint distance does not measure wall thickness.",
            )}
          >
            {t("封口夹角 ", "Angle ")}
            {difference.angle.toFixed(1)}° · {t("中点距 ", "Midpoints ")}
            {difference.midpoint.toFixed(2)} {t("× 相机高", "× camera height")}
          </span>
        )}
      </div>
    </div>
  );
}
