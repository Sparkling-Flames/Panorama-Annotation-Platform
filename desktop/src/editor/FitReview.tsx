import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, DraftingCompass, Eye, Layers, LocateFixed } from "lucide-react";
import { largestShift, project, unproject } from "../geometry/index.ts";
import type { FitOptions, Preview } from "../model.ts";
import { compareFit } from "./fitComparison.ts";
import { degrees } from "../geometry/axes.ts";
import { labels, Tool, type Common } from "./shared.tsx";
import "./fit.css";
import { ceilingLimit, heightAt, medianHeight, topShifts } from "../geometry/level.ts";
import { Pixel } from "./Pixel.tsx";

type Props = Pick<Common, "lang" | "selection" | "onSelect"> & {
  width: number;
  height: number;
  preview: Preview;
  actions?: {
    show: boolean;
    toggle: () => void;
    close: () => void;
    adopt: () => void;
    request: (options: FitOptions) => void;
  };
};

function deviationText(value: number | null) {
  if (value === null) return "—";
  if (value > 1e-7 && value < 0.005) return "<0.01°";
  return value.toFixed(2) + "°";
}

export function FitReview(props: Props) {
  return props.preview.options.level ? <LevelReview {...props} /> : <PlanReview {...props} />;
}

function PlanReview({ lang, selection, onSelect, width, preview, actions }: Props) {
  const t = labels(lang);
  const { walls, moves, joint } = useMemo(() => {
    const { walls, moves, joint } = compareFit(preview);
    return {
      joint,
      walls: walls.sort(
        (a, b) => Number(b.fitted) - Number(a.fitted) || Number(b.moved) - Number(a.moved),
      ),
      moves: moves
        .map((m) => ({
          ...m,
          ...largestShift(
            preview.input.pairs[m.number - 1],
            preview.output.pairs[m.number - 1],
            width,
          ),
        }))
        .sort((a, b) => b.px - a.px),
    };
  }, [preview, width]);
  const { method, keep, peer } = preview.options;
  const right = method === "right";
  const canKeep =
    !keep &&
    (method === "gentle" || method === "range") &&
    selection?.part !== "wall" &&
    moves.find((m) => m.id === selection?.id);
  const held = preview.input.pairs.findIndex((p) => p.id === keep);
  const [positions, setPositions] = useState(method === "straighten");
  const list = useRef<HTMLDivElement>(null);
  const axis = walls.find((w) => w.id === preview.options.axis);
  const angle = degrees(preview.angle);
  const count = walls.filter((w) => w.fitted).length;
  const remaining = right
    ? []
    : walls
        .filter((w) => !w.fixed && !w.fitted && (w.after ?? 0) > 1e-7)
        .sort((a, b) => b.after! - a.after!);
  const worst = remaining[0];
  const scope = right
    ? t("单角直角", "One corner")
    : preview.options.edges
      ? t("局部", "Range")
      : t("整圈", "All");
  const before = t("原稿", "Before"),
    after = t("建议", "Proposed");
  const showWalls = t("逐墙偏差", "Wall angles");
  const showMoves = t("角点位移", "Corner shifts") + " (" + moves.length + ")";
  useEffect(() => {
    list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [selection, positions]);
  return (
    <div className="pe-fit-review">
      <div className="pe-heading">
        <DraftingCompass className="pe-indicator" />
        <strong>
          {scope +
            " · " +
            count +
            (!preview.options.edges && count < walls.length ? "/" + walls.length : "") +
            t(" 段", count === 1 ? " wall" : " walls")}
        </strong>
        <span className="pe-grow" />
        {actions ? (
          <Tool label={t("显示建议", "Show fit")} active={actions.show} onClick={actions.toggle}>
            {actions.show ? <Eye /> : <Layers />}
            {actions.show ? t("只看原稿", "Original only") : t("叠加建议", "Show proposal")}
          </Tool>
        ) : (
          <span className="pe-caption">{t("规整回看", "Fit history")}</span>
        )}
      </div>
      <div className="pe-fit-reference">
        <span title={peer?.revisionId}>
          {peer
            ? t("对侧定稿 ", "Other final ") + peer.revisionId.slice(0, 8)
            : right
              ? t("仅调角 ", "Only #") + moves[0]?.number
              : axis
                ? t("基准墙 ", "Reference ") + axis.name
                : t("自动定轴", "Auto axes")}
        </span>
        <b>
          {joint !== null ? (
            t("夹角 ", "Angle ") + joint.toFixed(2) + "° → 90°"
          ) : (
            <>
              {t("主轴 ", "Axes ")}
              {Number(angle.toFixed(2))}° ⊥ {Number((angle + 90).toFixed(2))}°
            </>
          )}
        </b>
      </div>
      <div className="pe-fit-reference">
        <span>{t("最大位移 ", "Max shift ") + (moves[0]?.px ?? 0).toFixed(2) + " px"}</span>
        {right && actions && actions.show ? (
          <span>{t("轻拖对齐或点采用建议", "Snap or click Apply fit")}</span>
        ) : held >= 0 ? (
          <span>{t("保留角 ", "Keep #") + (held + 1)}</span>
        ) : method === "range" ? (
          <span>{t("手选限幅", "Bounded range")}</span>
        ) : method === "straighten" ? (
          <span>{t("整圈拉直", "Straighten room")}</span>
        ) : (
          method === "gentle" && <span>{t("小幅优先", "Small shifts")}</span>
        )}
      </div>
      {worst && (
        <button
          type="button"
          className="pe-fit-residual"
          aria-label={
            t("未锁定墙最大偏差 ", "Largest unlocked deviation ") +
            worst.name +
            " · " +
            deviationText(worst.after)
          }
          onClick={() => {
            setPositions(false);
            onSelect({ id: worst.id, part: "wall" });
          }}
        >
          <span>
            {t(`${remaining.length} 段未锁定墙仍有偏差`, `${remaining.length} unlocked off axis`)}
          </span>
          <b>
            {worst.name} · {deviationText(worst.after)}
          </b>
          <LocateFixed size={14} />
        </button>
      )}
      {positions ? (
        <p className="pe-fit-columns">
          {t(
            "原图最大端点偏移 · 平面位移（相机高度）",
            "Max pixel shift · plan shift in camera heights",
          )}
        </p>
      ) : (
        <div
          className="pe-fit-grid pe-fit-columns"
          title={t(
            "原稿和建议均按本次两条主轴计算最小夹角",
            "Angles use the nearer of the same two axes before and after",
          )}
        >
          <span>
            <LocateFixed />
            {t("墙段", "Wall")}
          </span>
          <span>{t("范围", "Scope")}</span>
          <span>{t("原稿偏差", "Before")}</span>
          <span>→</span>
          <span>{t("建议偏差", "After")}</span>
        </div>
      )}
      <div className="pe-fit-list" ref={list} key={preview.id + positions}>
        {positions
          ? moves.map(({ id, number, shift, px, part }) => (
              <button
                key={id}
                type="button"
                aria-pressed={selection?.id === id && selection.part !== "wall"}
                onClick={() => onSelect({ id, part })}
              >
                <b>{t("转角 ", "Corner ") + number}</b>
                <span>
                  {px.toFixed(2)} px · {shift.toPrecision(3)}
                </span>
              </button>
            ))
          : walls.map((wall) => {
              const role = wall.fitted
                ? wall.fixed
                  ? t("锁定参与", "Fit · fixed")
                  : t("参与规整", "Fitted")
                : wall.fixed
                  ? t("已锁定", "Locked")
                  : wall.moved
                    ? t("牵动邻墙", "Affected")
                    : t("选区外", "Outside");
              const from = deviationText(wall.before),
                to = deviationText(wall.after);
              return (
                <button
                  key={wall.id}
                  type="button"
                  className="pe-fit-grid"
                  data-fit={wall.fitted ? "fit" : wall.moved ? "affected" : "fixed"}
                  aria-label={t("定位墙段 ", "Locate wall ") + wall.name}
                  aria-description={role + " · " + before + " " + from + " → " + after + " " + to}
                  aria-pressed={selection?.part === "wall" && selection.id === wall.id}
                  onClick={() => onSelect({ id: wall.id, part: "wall" })}
                >
                  <b>{wall.name}</b>
                  <span>{role}</span>
                  <span>{from}</span>
                  <span>→</span>
                  <span>{to}</span>
                </button>
              );
            })}
        {preview.input.closure && (
          <p>{t("虚拟封口不参与规整，两端固定。", "Closure excluded. Both ends stay fixed.")}</p>
        )}
      </div>
      <div className="pe-fit-foot">
        <button type="button" onClick={() => setPositions(!positions)}>
          {positions ? showWalls : showMoves} <ChevronRight />
        </button>
        <span>
          {actions
            ? t("采用后可按 Ctrl+Z 撤销", "Undo with Ctrl+Z")
            : t("点编号定位", "Select to locate")}
        </span>
      </div>
      {actions && (
        <div className="pe-actions">
          {canKeep && (
            <Tool
              label={t("保留此角", "Keep this corner")}
              hint={t("固定在原稿位置并重算", "Recalculate from the original")}
              onClick={() =>
                actions.request({
                  ...(method === "range"
                    ? preview.options
                    : { method: "gentle", axis: preview.options.axis }),
                  keep: canKeep.id,
                })
              }
            >
              {t("保留角 ", "Keep #") + canKeep.number}
            </Tool>
          )}
          <Tool label={t("放弃建议", "Discard")} onClick={actions.close}>
            {t("放弃建议", "Discard")}
          </Tool>
          <Tool label={t("采用建议", "Apply fit")} kind="pe-primary" onClick={actions.adopt}>
            <Check />
            {t("采用建议", "Apply fit")}
          </Tool>
        </div>
      )}
    </div>
  );
}

function LevelReview({ lang, selection, onSelect, height, preview, actions }: Props) {
  const t = labels(lang);
  const topForm = useId();
  const level = preview.options.level!;
  const moves = topShifts(preview.input, preview.output, height);
  const h = medianHeight(preview.input);
  const i = Math.max(
    0,
    preview.input.pairs.findIndex((p) => p.id === selection?.id),
  );
  const anchor = preview.input.pairs[i];
  const limit = ceilingLimit(preview.input);
  const { x, z } = project(anchor)!;
  const minY = Math.max(0.01, unproject(x, z, limit).top.v * height);
  const useTop = (v: number) => {
    const height = heightAt(anchor, v);
    if (height) actions?.request({ level: { from: level.from, height } });
  };
  return (
    <div className="pe-level">
      <div className="pe-heading">
        <strong>
          {t("统一层高", "Level ceiling")} · {level.height.toFixed(3)}
        </strong>
        <span className="pe-grow" />
        {t("相机高度 = 1", "Camera = 1")}
      </div>
      {actions && (
        <form
          id={topForm}
          className="pe-location"
          onSubmit={(e) => {
            e.preventDefault();
            actions.adopt();
          }}
        >
          <span>{t("墙顶 ", "Top ") + (i + 1)} · Y</span>
          <Pixel
            key={level.height}
            label={t("墙顶 Y", "Top Y")}
            size={height}
            value={preview.output.pairs[i].top.v}
            min={minY}
            max={height / 2 - 0.01}
            commit={useTop}
          />
          <span>px</span>
          <span className="pe-grow" />
          <Tool
            label={t("以此墙顶为准", "Use this top")}
            hint={t("沿用该角规整后的墙顶高度", "Match the fitted top at this corner")}
            disabled={anchor.top.v >= 0.5 || anchor.top.v * height < minY}
            onClick={() => useTop(anchor.top.v)}
          >
            {t("以此墙顶为准", "Use this top")}
          </Tool>
        </form>
      )}
      {actions && (
        <input
          type="range"
          aria-label={t("目标层高", "Target height")}
          min={Math.min(level.height, Math.max(1.001, Math.floor(h * 650) / 1000))}
          max={Math.min(limit, Math.max(level.height, 1.2, h * 1.35))}
          step="0.001"
          value={level.height}
          onChange={(e) => actions.request({ level: { ...level, height: e.target.valueAsNumber } })}
        />
      )}
      <span>{t("墙顶位移 · 最大 ", "Top shifts · max ") + moves[0].px.toFixed(2)} px</span>
      <div className="pe-level-moves">
        {moves.map((m) => (
          <Tool
            key={m.id}
            label={t("定位墙顶 ", "Locate top ") + m.number}
            active={selection?.id === m.id}
            onClick={() => onSelect({ id: m.id, part: "top" })}
          >
            {m.number} · {m.px.toFixed(2)} px
          </Tool>
        ))}
      </div>
      {actions && (
        <div className="pe-actions">
          <Tool label={t("显示建议", "Show fit")} active={actions.show} onClick={actions.toggle}>
            {actions.show ? t("只看原稿", "Original") : t("叠加建议", "Overlay")}
          </Tool>
          <span className="pe-grow" />
          <Tool label={t("放弃建议", "Discard")} onClick={actions.close}>
            {t("取消", "Cancel")}
          </Tool>
          <button type="submit" form={topForm} className="pe-tool pe-primary">
            {t("采用层高", "Apply height")}
          </button>
        </div>
      )}
    </div>
  );
}
