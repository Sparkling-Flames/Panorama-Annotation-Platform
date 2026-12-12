import { useEffect, useRef, useState, type RefObject } from "react";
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
import type { Lang, Ring, UV } from "../model.ts";
import type { Selection } from "./editing.ts";
import { labels, Tool, type Common } from "./shared.tsx";
import { Loupe } from "./Panorama.tsx";
import { Plan } from "./Plan.tsx";
import { ModelPane } from "./ModelPane.tsx";

type StripProps = {
  lang: Lang;
  ring: Ring;
  selection: Selection | null;
  busy: boolean;
  select: (s: Selection) => void;
};

export function CornerStrip({ lang, ring, selection, busy, select }: StripProps) {
  const t = labels(lang);
  const { pairs } = ring;
  const n = pairs.length;
  const gaps = pairs.filter((p, i) => p.gapAfter && i < n - 1).length;
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = strip.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (el) el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selection?.id]);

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
          <div key={p.id} className={p.gapAfter ? "pe-break" : ""}>
            <Tool
              label={t("选择第 " + (i + 1) + " 个角", "Select corner " + (i + 1))}
              disabled={busy}
              active={selection?.id === p.id}
              onClick={() => select({ id: p.id, part: "bottom" })}
            >
              {i + 1}
              {p.locked && <LockKeyhole />}
            </Tool>
            {p.gapAfter && i < n - 1 && <Unlink />}
          </div>
        ))}
      </div>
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
  follow: RefObject<((point: UV) => void) | null>;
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
  follow,
  point,
  fallback,
  onPick,
  ...common
}: PreviewProps) {
  const t = labels(common.lang);
  const [tab, setTab] = useState<"plan" | "model" | "loupe">("plan");
  const [openedModel, setOpenedModel] = useState(false);
  const [hover, setHover] = useState<UV>();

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
          ? t("移动鼠标查看局部细节", "Move over the panorama for detail")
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
        {tab === "plan" && <Plan {...common} axis={axis} />}
        {openedModel && (
          <div className="pe-three-slot" hidden={tab !== "model"}>
            <ModelPane {...common} />
          </div>
        )}
        {tab === "loupe" && (
          <Loupe
            {...common}
            point={add ? (hover ?? fallback) : point}
            scale={Math.max(960, width * 3)}
            onPick={onPick}
          />
        )}
      </div>
      <div className="pe-assumption">{caption}</div>
    </div>
  );
}
