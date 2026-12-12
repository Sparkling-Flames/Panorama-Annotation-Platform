import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Download, NotebookPen, Users } from "lucide-react";
import { adjust, type Adjustment, type Comparison, type Filter } from "../consensus/index.ts";
import { teamChanges } from "../consensus/selection.ts";
import type { Job, Project } from "../contracts.ts";
import type { Lang } from "../model.ts";
import type { ReviewPlan } from "../project/decisions.ts";
import { rows as projectRows, type Row } from "../project/rows.ts";
import { atReview } from "../project/reviewFrame.ts";
import { targetLabel } from "../spaces.ts";
import { request } from "../ui/bridge.ts";
import { Modal, type Text } from "../ui/common.tsx";
import { DecisionSheet, SavedReference } from "./DecisionSheet.tsx";
import { EvidenceMap } from "./EvidenceMap.tsx";
import { ReviewOptions, TeamList } from "./ReviewOptions.tsx";
import { VersionSheet } from "./VersionSheet.tsx";
import { Segment } from "./Segment.tsx";
import "./study.css";

type Props = {
  project: Project;
  rows: Row[];
  lang: Lang;
  t: Text;
  exit: () => void;
  open: (row: Row, record?: string) => void;
  save: (plan: ReviewPlan, done: (id: string) => void) => void;
  download: () => void;
};

// An explicit classification applies to the record it named, never a replacement revision.
function currentFilter(project: Project, job: Job): Filter {
  const previous = project.reviews?.findLast(
    ({ algorithm: a }) =>
      a.taskId === job.taskId || (job.space && job.space.groupId === a.space?.groupId),
  );
  const targets = previous?.algorithm.filter.targets;
  return targets ? { targets } : {};
}

// Pairwise matching runs in the project's file worker. Ignore a reply for
// another task or filter even if the user navigates before the worker returns.
function useComparison(
  taskId: string,
  filter: Filter,
  saved?: Comparison,
): { value?: Comparison; error?: string } {
  const [result, set] = useState<{
    filter: Filter;
    taskId: string;
    value?: Comparison;
    error?: string;
  }>();
  useEffect(() => {
    if (saved) return;
    let current = true;
    request<Comparison>("compare", { taskId, filter }).then(
      (value) => {
        if (current) set({ taskId, filter, value });
      },
      (error) => {
        if (current) set({ taskId, filter, error: error.message });
      },
    );
    return () => {
      current = false;
    };
  }, [taskId, filter, saved]);
  if (saved) return { value: saved };
  return result?.taskId === taskId && result.filter === filter ? result : {};
}

type Sheet = "version" | "filter" | "save" | "reference" | "leave" | null;
type Edge = [string, string];

export function Study({ project, rows, lang, t, exit, open, save, download }: Props) {
  const jobs = useMemo(
    () =>
      Array.from(
        new Map(rows.filter((r) => !r.task.source).map(({ task }) => [task.taskId, task])).values(),
      ),
    [rows],
  );
  const [taskId, choose] = useState(jobs[0].taskId);
  const job = jobs.find((j) => j.taskId === taskId)!;
  const [version, setVersion] = useState("");
  const [filter, setFilter] = useState(() => currentFilter(project, job));
  const [sheet, setSheet] = useState<Sheet>(null);
  const [edits, change] = useState<Adjustment[]>([]);
  const [marked, mark] = useState<Edge[]>([]);
  const [picked, pick] = useState<string[]>();
  const [person, show] = useState("");
  const [raw, showRaw] = useState(false);
  const [touched, touch] = useState(false);
  const versions = project.reviews?.filter((d) => d.algorithm.taskId === taskId) ?? [];
  const saved = versions.find((d) => d.id === version);
  const { value: original, error } = useComparison(taskId, filter, saved?.algorithm);
  const revised = useMemo(
    () => saved?.adjusted ?? (original && edits.length ? adjust(original, edits) : undefined),
    [saved, original, edits],
  );
  const updates = useMemo(
    () => (saved ? teamChanges(saved.algorithm, rows) : undefined),
    [saved, rows],
  );
  const [next, queue] = useState<() => void>();
  const [pinAlert, warn] = useState(false);
  const pins: Edge[] = saved ? saved.inspected.map((w) => [w.a, w.b]) : marked;
  const pending = !saved && (edits.length > 0 || pins.length > 0 || touched);
  const dirty = pending || sheet === "save" || sheet === "filter";
  useEffect(() => {
    window.pano.dirty(dirty);
    return () => window.pano.dirty(false);
  }, [dirty]);
  if (!original)
    return (
      <div className="ev-toolbar" role="status">
        <button className="btn" onClick={exit}>
          <ArrowLeft />
          {t("返回项目", "Back to project")}
        </button>
        {error || t("正在对齐首稿的上下墙角…", "Matching corners across first submissions…")}
      </div>
    );
  const c = raw ? original : (revised ?? original);
  const first = c.walls.find((w) => !w.virtual.length && w.direct.length < c.N) ?? c.walls[0];
  const selection = picked ?? (first ? [first.a, first.b] : c.groups.slice(0, 2).map((g) => g.id));
  const [a, b] = selection;
  const viewer = person || (c.N < 3 ? c.inputs[0]?.participantId : "") || "";

  function reset() {
    warn(false);
    pick(undefined);
    show("");
    change([]);
    mark([]);
    showRaw(false);
    touch(false);
    setSheet(null);
  }
  function navigate(go: () => void) {
    if (!pending) {
      reset();
      go();
      return;
    }
    queue(() => go);
    setSheet("leave");
  }
  function move(edit?: Adjustment) {
    const updated = edit ? [...edits, edit] : edits.slice(0, -1);
    if (pins.length) {
      const after = updated.length ? adjust(original!, updated) : original!;
      const ids = new Set(after.groups.map((g) => g.id));
      if (pins.some(([a, b]) => !ids.has(a) || !ids.has(b))) {
        warn(true);
        return;
      }
    }
    warn(false);
    change(updated);
    pick(undefined);
    show("");
  }
  function checkCorner(id: string) {
    pick(a && !b && a !== id ? [a, id] : [id]);
  }
  function submit(plan: ReviewPlan) {
    save(plan, (id) => {
      reset();
      setVersion(id);
    });
  }
  const close = () => setSheet(null);
  const imageNames = new Map(project.assets.map((asset) => [asset.id, asset.name]));
  const images = Array.from(new Set(jobs.map((j) => j.media.id)));
  const view = (id: string) =>
    navigate(() => {
      choose(id);
      setVersion("");
      setFilter(
        currentFilter(
          project,
          jobs.find((j) => j.taskId === id)!,
        ),
      );
    });
  return (
    <section className="ev-study">
      <div className="ev-toolbar">
        <button
          className="icon-btn"
          aria-label={t("返回项目", "Back to project")}
          onClick={() => navigate(exit)}
        >
          <ArrowLeft />
        </button>
        <h3>
          <Users size={18} />
          {t("多人复核", "Group review")}
        </h3>
        <select
          className="field ev-image"
          value={job.media.id}
          aria-label={t("复核全景", "Review image")}
          title={imageNames.get(job.media.id)}
          onChange={(e) => view(jobs.find((j) => j.media.id === e.target.value)!.taskId)}
        >
          {images.map((id) => (
            <option key={id} value={id}>
              {imageNames.get(id)} · {id.slice(0, 6)}
            </option>
          ))}
        </select>
        <select
          className="field ev-target"
          value={taskId}
          aria-label={t("复核目标", "Review target")}
          onChange={(e) => view(e.target.value)}
        >
          {jobs
            .filter((j) => j.media.id === job.media.id)
            .map((j) => (
              <option key={j.taskId} value={j.taskId}>
                {targetLabel(j)} ·{" "}
                {j.purpose === "trial" ? t("试标", "Trial") : t("正式", "Formal")} ·{" "}
                {j.assist ? t("可选规整", "Optional") : t("手工", "Manual")} ·{" "}
                {j.taskId.slice(0, 5)}
              </option>
            ))}
        </select>
        <select
          className="field ev-version"
          aria-label={t("复核版本", "Review version")}
          value={version}
          onChange={(e) => {
            const id = e.target.value;
            navigate(() => {
              setVersion(id);
              if (!id) setFilter(currentFilter(project, job));
            });
          }}
        >
          <option value="">{t("当前回件", "Current")}</option>
          {versions.map((v, i) => (
            <option key={v.id} value={v.id}>
              v{i + 1} · {v.expert.reviewer} ·{" "}
              {v.expert.state === "open" ? t("未决", "Open") : t("已选参考", "Reference")}
            </option>
          ))}
        </select>
        {revised && (
          <button
            className="btn small"
            onClick={() => {
              showRaw(!raw);
              pick(undefined);
            }}
          >
            {raw ? t("查看调整", "Adjusted") : t("原始分组", "Original")}
          </button>
        )}
        <button
          className="btn"
          disabled={!project.reviews?.length}
          onClick={download}
          title={t("导出项目全部已存复核版本", "Export all saved reviews")}
        >
          <Download />
          {t("导出复核", "Export reviews")}
        </button>
        {!saved && (
          <button className="btn primary" onClick={() => setSheet("save")}>
            <NotebookPen />
            {t("记录裁决", "Decide")}
          </button>
        )}
      </div>
      <div className="ev-state">
        <strong>
          {c.N < 3
            ? t("仅对照个人答卷", "Individual comparison only")
            : c.ring
              ? c.source === "algorithm"
                ? t("算法候选", "Algorithm candidate")
                : t("调整后候选", "Adjusted candidate")
              : t("尚未形成有效轮廓", "No valid outline")}
        </strong>
        {saved ? (
          <>
            <span className="clip" title={saved.expert.reason}>
              {new Date(saved.at).toLocaleString(lang === "zh" ? "zh-CN" : "en-GB")} ·{" "}
              {saved.expert.reviewer} · {saved.expert.reason}
            </span>
            {!!updates?.people.length && (
              <b>
                {t("变更 ", "Changed ")}
                {updates.people.length}
                {t(" 人", " people")} · N {c.N} → {updates.currentN}
              </b>
            )}
            <button className="link" onClick={() => setSheet("version")}>
              {t("版本依据", "Version details")}
            </button>
            {saved.expert.reference && (
              <button className="link" onClick={() => setSheet("reference")}>
                {t("查看专家参考", "Expert reference")}
              </button>
            )}
            <button
              className="link"
              onClick={() => {
                reset();
                setFilter(original.filter);
                setVersion("");
              }}
            >
              {t("沿用条件新建比较", "Compare again")}
            </button>
          </>
        ) : (
          <span className="clip">
            {pending ? t("复核修改尚未保存。", "Review edits are unsaved. ") : ""}
            {t(
              "点选两个角查证直连。点人员查看首稿，标记要随裁决保存的墙段。",
              "Pick two corners to verify a wall. Select a person to inspect their outline. Mark segments to keep.",
            )}
          </span>
        )}
      </div>
      {pinAlert && (
        <div role="alert" className="ev-warning">
          {t(
            "这次调整会移除已标记墙段的端点。请先点选相应墙段，取消标记。",
            "This would remove an endpoint of a marked segment. Unmark that segment first.",
          )}
        </div>
      )}
      <div className="ev-columns">
        <TeamList
          c={c}
          job={job}
          person={viewer}
          t={t}
          onPerson={show}
          open={(id, record) => {
            const source = saved ? projectRows(atReview(project, saved.frame)) : rows;
            open(
              source.find((r) => r.task.id === id)!,
              record,
            );
          }}
          options={saved ? undefined : () => setSheet("filter")}
        />
        <EvidenceMap
          key={taskId}
          comparison={c}
          a={a}
          b={b}
          person={viewer}
          onCorner={checkCorner}
          onPerson={show}
          lang={lang}
          t={t}
        />
        <Segment
          c={c}
          selection={selection}
          t={t}
          lang={lang}
          pick={pick}
          show={show}
          person={viewer}
          edit={saved || raw ? undefined : move}
          pin={
            saved || raw
              ? undefined
              : (v) => {
                  warn(false);
                  mark(v);
                }
          }
          pins={raw ? [] : pins}
        />
      </div>
      {sheet === "filter" && (
        <ReviewOptions
          c={original}
          job={job}
          rows={rows}
          close={close}
          t={t}
          apply={(v) =>
            navigate(() => {
              setFilter(v);
              touch(true);
            })
          }
        />
      )}
      {sheet === "version" && saved && updates && (
        <VersionSheet t={t} decision={saved} updates={updates} rows={rows} close={close} />
      )}
      {sheet === "save" && (
        <DecisionSheet
          job={job}
          lang={lang}
          t={t}
          close={close}
          original={original}
          adjusted={revised}
          inspected={pins}
          submit={submit}
        />
      )}
      {sheet === "reference" && saved && (
        <SavedReference decision={saved} job={job} lang={lang} t={t} close={close} />
      )}
      {sheet === "leave" && (
        <Modal
          t={t}
          title={t("保留本次复核？", "Keep this review?")}
          onClose={close}
          footer={
            <>
              <button
                className="btn"
                onClick={() => {
                  reset();
                  next?.();
                }}
              >
                {t("放弃修改并继续", "Discard and continue")}
              </button>
              <button className="btn primary" onClick={() => setSheet("save")}>
                {t("记录裁决", "Decide")}
              </button>
            </>
          }
        >
          <p>
            {t(
              "更换任务或比较条件会清空当前标记和对应调整。可先另存未决版本。",
              "Switching tasks or filters discards unsaved changes. You can save an open decision first.",
            )}
          </p>
        </Modal>
      )}
    </section>
  );
}
