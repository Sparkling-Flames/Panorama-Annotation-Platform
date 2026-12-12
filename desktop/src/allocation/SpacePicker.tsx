import { useState } from "react";
import { MapPin, Plus, X } from "lucide-react";
import type { Asset, Job, SpacePlan } from "../contracts.ts";
import type { UV } from "../model.ts";
import { planOf, spaceKey } from "../spaces.ts";
import { media } from "../ui/bridge.ts";
import type { Text } from "../ui/common.tsx";

type Target = { label: string; anchor?: UV };
export type Selection = { image: string; kind: SpacePlan["kind"]; targets: Target[] };

const title = (kind: Selection["kind"], i: number, t: Text) =>
  (kind === "doorway" ? t("房间 ", "Room ") : t("范围 ", "Scope ")) + spaceKey(i);

export function initialSpaces(kind: Selection["kind"], image: string, t: Text): Selection {
  return { image, kind, targets: [0, 1].map((i) => ({ label: title(kind, i, t) })) };
}

export function prepareSpaces(s: Selection, t: Text): { plan?: SpacePlan; error?: string } {
  const targets: SpacePlan["targets"] = [];
  for (const [i, { label, anchor }] of s.targets.entries()) {
    if (!anchor) return { error: t("请在图上定位 ", "Mark on the image · ") + spaceKey(i) };
    if (!label.trim() || targets.some((item) => label.trim() === item.label))
      return { error: t("请分别填写不同的名称", "Give each space a distinct name") };
    targets.push({ label: label.trim(), anchor });
  }
  return { plan: { kind: s.kind, targets } };
}

export function SpacePicker({
  s,
  assets,
  groups,
  nameOf,
  change,
  reuse,
  t,
}: {
  s: Selection;
  assets: Asset[];
  groups: Job[][];
  nameOf: (asset: Asset) => string;
  change: (next: Selection) => void;
  reuse: (job: Job) => void;
  t: Text;
}) {
  const [index, select] = useState(0);
  const { image, kind, targets } = s;
  const key = spaceKey(index);
  const options = new Map<string, Job[]>();
  for (const jobs of groups) {
    const first = jobs[0];
    if (!first.source && first.space?.kind === kind && first.media.id === image)
      options.set(first.space.groupId, jobs);
  }
  function update(i: number, patch: Partial<Target>) {
    change({ ...s, targets: targets.map((v, j) => (j === i ? { ...v, ...patch } : v)) });
  }
  return (
    <div className="space-setup">
      <select
        className="field"
        aria-label={t("空间原图", "Source panorama")}
        value={image}
        onChange={(e) => {
          select(0);
          change(initialSpaces(kind, e.target.value, t));
        }}
      >
        {assets.map((a) => (
          <option key={a.id} value={a.id}>
            {nameOf(a)}
          </option>
        ))}
      </select>
      {!!options.size && (
        <select
          className="field"
          aria-label={t("复用已发范围", "Reuse an issued group")}
          value=""
          onChange={(e) => {
            const jobs = options.get(e.target.value);
            if (!jobs) return;
            change({ image, ...planOf(jobs)! });
            reuse(jobs[0]);
            select(0);
          }}
        >
          <option value="">
            {t(
              "追加人员可复用已发范围和作答条件…",
              "Reuse targets and conditions for more people…",
            )}
          </option>
          {Array.from(options, ([id, jobs]) => (
            <option key={id} value={id}>
              {jobs.map((j) => j.space!.label).join(" / ")} · {id.slice(0, 8)}
            </option>
          ))}
        </select>
      )}
      <div className="space-instruction">
        <MapPin size={16} />
        <span>
          {t("点图定位 ", "Click to locate ")}
          <b>{key}</b> ·{" "}
          {kind === "doorway"
            ? t(
                "点在门两侧房间内，封口由标注者分别画。",
                "Mark inside each room. Annotators define each threshold.",
              )
            : t(
                "点在各范围内，用名称说明边界，范围可以重叠。",
                "Mark and describe each scope. Overlap is allowed.",
              )}
        </span>
      </div>
      <button
        className="space-map"
        aria-label={t("在原图定位空间 ", "Mark space on panorama ") + key}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const u = (e.clientX - rect.left) / rect.width,
            v = (e.clientY - rect.top) / rect.height;
          if (!(u >= 0 && u < 1 && v >= 0 && v <= 1)) return;
          update(index, { anchor: { u, v } });
          const next = targets.findIndex((item, i) => i !== index && !item.anchor);
          if (next >= 0) select(next);
        }}
      >
        <img alt="" draggable={false} src={media(image)} />
        {targets.map(
          ({ anchor }, i) =>
            anchor && (
              <span key={i} style={{ left: anchor.u * 100 + "%", top: anchor.v * 100 + "%" }}>
                {spaceKey(i)}
              </span>
            ),
        )}
      </button>
      {targets.map(({ label, anchor }, i) => (
        <div key={i} className="space-input">
          <button className="btn small" aria-pressed={index === i} onClick={() => select(i)}>
            <b>{spaceKey(i)}</b> {anchor ? t("重定位", "Reposition") : t("待定位", "Mark")}
          </button>
          <input
            className="field"
            aria-label={t("空间名称 ", "Space name ") + spaceKey(i)}
            value={label}
            onChange={(e) => update(i, { label: e.target.value })}
          />
          {targets.length > 2 && (
            <button
              className="icon-btn"
              aria-label={t("移除范围 ", "Remove scope ") + spaceKey(i)}
              onClick={() => {
                select(0);
                change({ ...s, targets: targets.filter((_, j) => j !== i) });
              }}
            >
              <X />
            </button>
          )}
        </div>
      ))}
      {kind === "candidate" && (
        <button
          className="link"
          onClick={() => {
            const i = targets.length;
            select(i);
            change({ ...s, targets: [...targets, { label: title(kind, i, t) }] });
          }}
        >
          <Plus />
          {t("增加候选范围", "Add scope")}
        </button>
      )}
    </div>
  );
}
