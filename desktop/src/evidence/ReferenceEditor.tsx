import { useMemo, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import type { Job } from "../contracts.ts";
import type { Drawing, Lang, Ring } from "../model.ts";
import { Editor } from "../editor/Editor.tsx";
import { pending } from "../core/history.ts";
import { labels } from "../editor/shared.tsx";
import { validateRing } from "../geometry/index.ts";
import { missingClosure, targetLabel } from "../spaces.ts";
import { media } from "../ui/bridge.ts";
import "./referenceEditor.css";

type Props = {
  job: Job;
  lang: Lang;
  value: Ring;
  draft?: Drawing;
  allowFit?: boolean;
  onCancel: () => void;
  onChange: (next: Ring, drawing: Drawing) => void;
};

export function ReferenceEditor({
  job,
  lang,
  value,
  draft,
  allowFit = false,
  onCancel,
  onChange,
}: Props) {
  const t = labels(lang);
  const [busy, setBusy] = useState(false);
  const [drawing, setDrawing] = useState<Drawing>(
    () =>
      draft ?? {
        ring: structuredClone(value),
        sequence: 0,
        past: [],
        future: [],
        previews: [],
      },
  );
  const { ring } = drawing;
  const problem = useMemo(() => validateRing(ring)[0], [ring]);
  const warning = busy
    ? t("请先完成或取消当前操作。", "Finish or cancel the current edit first.")
    : pending(drawing)
      ? t("请先采用或放弃建议。", "Apply or dismiss the preview first.")
      : missingClosure(ring, job.space)
        ? t("请先标明封口和依据。", "Confirm the opening and its evidence first.")
        : problem?.[lang];
  const target = targetLabel(job);
  return (
    <section className="reference-editor" aria-label={t("专家副本", "Expert copy")}>
      <header>
        <strong className="kicker">
          <Copy />
          {t("专家副本", "Expert copy")}
        </strong>
        <b className="clip" title={target}>
          {target}
        </b>
        <span className={"clip " + (warning ? "reference-warning" : "muted")} role="status">
          {warning ??
            t(
              "仅修改此副本，返回复核后可另存裁决。",
              "Only this copy changes. Save the decision separately after review.",
            )}
        </span>
        <div className="actions">
          <button type="button" className="btn" onClick={onCancel}>
            <X />
            {t("取消编辑", "Cancel edit")}
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={!!warning}
            onClick={() => onChange(ring, drawing)}
          >
            <Check />
            {t("使用此轮廓", "Use this outline")}
          </button>
        </div>
      </header>
      <Editor
        src={media(job.media.id)}
        width={job.media.width}
        height={job.media.height}
        lang={lang}
        space={job.space}
        assist={allowFit}
        level={allowFit && !job.space}
        value={drawing}
        onBusy={setBusy}
        onChange={setDrawing}
      />
    </section>
  );
}
