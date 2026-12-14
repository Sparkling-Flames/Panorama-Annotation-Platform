import { useState } from "react";
import { Check, PanelsTopLeft, Unlink } from "lucide-react";
import type { Space } from "../contracts.ts";
import { CLOSURE_EVIDENCE, type Closure, type Lang, type Ring } from "../model.ts";
import { edgeName } from "./fitComparison.ts";
import { edgeRef, isCurrent, setClosure, toggleGap, type Edge } from "./editing.ts";
import { closureText, evidenceLabel, labels, Tool } from "./shared.tsx";

type Props = {
  lang: Lang;
  space: Space;
  ring: Ring;
  edit: (r: Ring) => void;
  readOnly: boolean;
  busy: boolean;
  broken: boolean;
  joint: boolean;
  comparing: boolean;
  toggleJoint?: () => void;
  shareAxis?: { side: string; preview?: () => void };
};

export function Boundary({
  lang,
  space,
  ring,
  edit,
  readOnly,
  busy,
  broken,
  joint,
  comparing,
  toggleJoint,
  shareAxis,
}: Props) {
  const t = labels(lang);
  const { pairs, closure } = ring;
  const doorway = space.kind === "doorway";
  const [choice, setChoice] = useState<Edge>();
  const [evidence, setEvidence] = useState<Closure["evidence"] | "">(closure?.evidence ?? "");
  const n = pairs.length;
  const selected = choice ?? (n >= 2 ? edgeRef(ring, closure?.from ?? pairs[0].id) : undefined);
  const current = selected && isCurrent(ring, selected) ? selected : undefined;
  const title = doorway ? t("门槛封口", "Threshold") : t("范围封口", "Boundary");
  const submit = closure ? t("更新封口", "Update") : t("设为封口", "Mark opening");
  const replacing = !!closure && current && current.first !== closure.from;
  const unchanged = closure && !replacing && evidence === closure.evidence;
  let hint = doorway
    ? t(
        "未定位 · 先画门槛两端，上点取房间墙顶，避开门楣",
        "Mark both ends. Use the room ceiling above the lintel.",
      )
    : t("可选 · 仅将非实体边标为封口", "Optional · mark a boundary only where there is no wall.");
  if (doorway && n === 2)
    hint = t(
      "两端已画好 · 选择依据，点击「设为封口」",
      "Both ends drawn. Choose the evidence and click Mark opening.",
    );
  if (doorway && n > 2)
    hint = t(
      "选相邻两角 · 有遮挡时选最合理的位置，标为推测",
      "Pick two adjacent corners. If obscured, mark your best estimate as inferred.",
    );
  if (readOnly)
    hint = doorway ? t("门槛未定位", "Threshold not marked") : t("无虚拟边", "No virtual edge");
  if (broken)
    hint = t(
      "封口已断开，请重新指定相邻两角",
      "Opening disconnected. Select adjacent corners again.",
    );
  if (closure) {
    const label = closureText(ring, t);
    if (replacing)
      hint = label + t(" · 更新后原封口留作缺口", " · Update to leave the old opening as a gap.");
    else if (!unchanged)
      hint = label + t(" · 点击更新后生效", " · Click Update to confirm changes");
    else hint = label + t(" · 虚线处无墙", " · Dashed, no wall");
  }
  const jointLabel = t("联看两室", "Both rooms");
  const axisLabel = t(
    "按 " + shareAxis?.side + " 室主轴预览",
    "Fit to " + shareAxis?.side + " axes",
  );
  return (
    <div className="pe-boundary">
      <strong>{title}</strong>
      {!readOnly && (
        <>
          <select
            aria-label={t("封口端点", "Boundary ends")}
            value={current?.first ?? ""}
            disabled={busy || n < 2}
            onChange={(e) => setChoice(edgeRef(ring, e.target.value))}
          >
            {!current && (
              <option value="" disabled>
                {n < 2 ? t("待画", "Pending") : t("重选", "Reselect")}
              </option>
            )}
            {n >= 2 &&
              pairs.slice(0, n === 2 ? 1 : n).map((p, i) => (
                <option key={p.id} value={p.id}>
                  {edgeName(ring, i)}
                </option>
              ))}
          </select>
          <select
            aria-label={t("封口依据", "Boundary evidence")}
            value={evidence}
            disabled={busy || n < 2}
            onChange={(e) => setEvidence(e.target.value as Closure["evidence"])}
          >
            <option value="" disabled>
              {t("选择依据", "Evidence")}
            </option>
            {CLOSURE_EVIDENCE.map((key) => (
              <option key={key} value={key}>
                {evidenceLabel(key, t)}
              </option>
            ))}
          </select>
          <Tool
            label={submit}
            disabled={busy || !current || !evidence || unchanged}
            kind="pe-boundary-submit"
            onClick={() =>
              current && evidence && edit(setClosure(ring, current, space.groupId, evidence))
            }
          >
            <Check />
            {submit}
          </Tool>
          {closure && (
            <Tool
              label={t("断开封口", "Remove opening")}
              disabled={busy}
              onClick={() => edit(toggleGap(ring, closure.from))}
            >
              <Unlink />
            </Tool>
          )}
        </>
      )}
      <span className={"pe-hint" + (broken ? " pe-warning" : "")} role="status" title={hint}>
        {hint}
      </span>
      {shareAxis && (
        <Tool
          label={axisLabel}
          hint={
            shareAxis.preview
              ? t(
                  "仅调整本室，保留封口和对侧定稿",
                  "Fit only this room. Keep both openings and the other final.",
                )
              : t(
                  "需本室闭合且对侧指定空间定稿有唯一主轴",
                  "Close this room. The opposite room needs a final with a unique axis.",
                )
          }
          disabled={!shareAxis.preview}
          onClick={() => shareAxis.preview?.()}
        >
          {axisLabel}
        </Tool>
      )}
      {toggleJoint && (
        <Tool
          label={jointLabel}
          active={joint}
          disabled={comparing}
          hint={comparing ? t("请先退出对照", "Close comparison first") : undefined}
          onClick={toggleJoint}
        >
          <PanelsTopLeft />
          {jointLabel}
        </Tool>
      )}
    </div>
  );
}
