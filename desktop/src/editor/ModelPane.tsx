import { useLayoutEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { createScene, type Comparison, type Failure, type MaterialMode } from "./scene.ts";
import { labels, Tool, type Common } from "./shared.tsx";

function choices<T extends string>(active: T, choose: (value: T) => void, options: [T, string][]) {
  return options.map(([value, label]) => (
    <Tool key={value} label={label} active={active === value} onClick={() => choose(value)}>
      {label}
    </Tool>
  ));
}

export function ModelPane({
  src,
  lang,
  onSelect,
  room,
  proposal,
  companion,
  selection,
  readOnly,
  visible,
  previewId,
}: Common & { readOnly: boolean; visible: boolean; previewId?: string }) {
  const t = labels(lang);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<ReturnType<typeof createScene> | null>(null);
  const select = useRef(onSelect);
  select.current = onSelect;
  const [mode, setMode] = useState<MaterialMode>("white");
  // The read-only project viewer already has its own layer controls.
  const [view, setView] = useState<Comparison>("after");
  const comparison = !readOnly && proposal ? view : undefined;
  const [problem, setProblem] = useState<Failure | null>(null);
  const [retry, setRetry] = useState(0);
  const retryScene = () => setRetry((id) => id + 1);
  // Sliding the ceiling replaces the geometry, not the comparison session.
  const session = previewId ?? proposal;
  useLayoutEffect(() => {
    setView("after");
  }, [session]);
  useLayoutEffect(() => {
    setProblem(null);
    try {
      const model = createScene(
        canvas.current!,
        src,
        (s) => select.current(s),
        setProblem,
        retryScene,
      );
      scene.current = model;
      return () => {
        scene.current = null;
        model.dispose();
      };
    } catch {
      setProblem("webgl");
    }
  }, [src, retry]);
  useLayoutEffect(() => {
    if (!visible) return;
    try {
      scene.current?.update({ room, proposal, companion, selection, mode, comparison });
    } catch {
      setProblem("webgl");
    }
  }, [visible, room, proposal, companion, mode, selection, comparison, retry, src]);
  const unavailable = problem && problem !== "texture";
  const texturedError = problem === "texture" && mode === "texture";
  return (
    <div className="pe-model" hidden={!visible}>
      <canvas key={retry} ref={canvas} aria-label={t("房间三维模型", "3D room")} />
      {unavailable ? (
        <div className="pe-failure">
          <p>
            {problem === "context"
              ? t(
                  "WebGL 连接中断，二维编辑仍可用。",
                  "WebGL context lost. You can still edit in 2D.",
                )
              : t("WebGL 不可用，请切换到俯视图。", "WebGL unavailable. Switch to the plan.")}
          </p>
          <Tool label={t("重试", "Retry")} onClick={retryScene}>
            {t("重试", "Retry")}
          </Tool>
        </div>
      ) : (
        <>
          <div className="pe-modes">
            {choices(mode, setMode, [
              ["white", t("白模", "Solid")],
              ["wire", t("线框", "Wire")],
              ["texture", t("纹理", "Texture")],
            ])}
            <Tool label={t("重置视角", "Reset view")} onClick={() => scene.current?.fit()}>
              <RotateCcw />
            </Tool>
          </div>
          {comparison && (
            <div
              className="pe-modes pe-compare-model"
              role="group"
              aria-label={t("三维规整对照", "3D fit comparison")}
            >
              {choices(comparison, setView, [
                ["before", t("原稿", "Original")],
                ["after", t("修正后", "After fit")],
                ["overlay", t("叠加", "Overlay")],
              ])}
            </div>
          )}
          {texturedError && (
            <span className="pe-empty">
              {t("纹理不可用，已切回白模", "Texture unavailable. Showing solid.")}
            </span>
          )}
          {!room.walls.length && !room.closure && !companion && !texturedError && (
            <span className="pe-empty">
              {t("连接两个墙角后查看墙面", "Connect two corners to preview walls")}
            </span>
          )}
        </>
      )}
    </div>
  );
}
