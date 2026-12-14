import { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Download,
  FileClock,
  FilePenLine,
  List,
  MoreHorizontal,
  SkipForward,
} from "lucide-react";
import type { ReportInput, Work } from "../contracts.ts";
import { SpecialCases } from "../ui/SpecialCases.tsx";
import type { Drawing } from "../model.ts";
import { companionOf, DOOR_AXIS, targetLabel } from "../spaces.ts";
import { current } from "../core/work.ts";
import { Editor } from "../editor/Editor.tsx";
import { Frame, Modal, type Shell, useShell } from "../ui/common.tsx";
import { Notice, WorkerHome } from "../ui/WorkerHome.tsx";
import { FinishDialog, TaskList, versionLabel, progress } from "../ui/TaskDialogs.tsx";
import { useDraft } from "../ui/useDraft.ts";
import { media, request } from "../ui/bridge.ts";

function WorkerApp() {
  const shell = useShell("worker");
  const [work, setWork] = useState<Work | null>(null);
  const [session, setSession] = useState(0);
  if (!work) return <WorkerHome shell={shell} setWork={setWork} />;
  if (!work.consent) return <Notice shell={shell} m={work.manifest} setWork={setWork} />;
  return (
    <Session
      key={session}
      shell={shell}
      work={work}
      setWork={(next) => {
        // Skipping the last pending task can change its saved preview without changing IDs.
        setSession((value) => value + 1);
        setWork(next);
      }}
    />
  );
}

type Sheet = "finish" | "export" | "tasks" | "notice" | "options" | "cancel" | "saved" | null;
function Session({
  work: initial,
  shell,
  setWork,
}: {
  work: Work;
  shell: Shell;
  setWork: (work: Work | null) => void;
}) {
  const { lang, t, run, busy, info, dismiss } = shell;
  const [work, setProgress] = useState(initial);
  const m = work.manifest,
    tasks = m.tasks;
  const pos = tasks.findIndex((task) => task.id === work.selected);
  const item = current(work);
  const job = tasks[pos];
  const other = companionOf(m, job);
  const sibling = other && work.items[other.id];
  const ready = tasks.filter((j) => work.items[j.id].revisions.length > 0).length;
  const [paired, setPaired] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(item.skipped ? "tasks" : null);
  const [lastFile, setLastFile] = useState("");
  const { draft, state, latest, update, flush, retry } = useDraft(
    item.draft,
    (!sheet || sheet === "finish") && !busy,
    paired,
    (saved) => {
      // saveDraft clears the skip flag. Reflect that commit without restarting the editor.
      setProgress((prev) => {
        const entry = current(prev);
        if (!entry.skipped) return prev;
        const updated = { ...entry, draft: saved, skipped: false };
        return { ...prev, items: { ...prev.items, [prev.selected]: updated } };
      });
    },
  );
  const version = item.revisions.at(-1);
  const drawing: Drawing = draft?.drawing ?? {
    ring: version!.ring,
    previews: version!.previews,
    sequence: 0,
    past: [],
    future: [],
  };
  const close = () => setSheet(null);
  function act(action: string, data?: string | ReportInput) {
    if (paired) {
      info(t("请完成或取消当前点对。", "Finish or cancel the current pair."));
      return;
    }
    void run(t("正在保存进度", "Saving your work"), async () => {
      await flush();
      if (action === "select" && data === work.selected && !item.skipped) {
        close();
        return;
      }
      const next = await request<Work | undefined>(action, data);
      window.pano.dirty(false);
      close();
      setWork(next ?? null);
    });
  }
  function save(backup: boolean) {
    void run(
      backup ? t("正在保存恢复副本", "Saving backup") : t("正在导出结果", "Exporting"),
      async () => {
        if (!backup) await flush();
        const path = await request<string | undefined>(
          backup ? "backup" : "export",
          backup ? latest.current : undefined,
        );
        if (!path) return;
        if (backup) {
          info(
            t(
              "恢复副本已保存。恢复时请同时提供原任务包。",
              "Recovery copy saved. Keep the original package.",
            ),
          );
          close();
        } else {
          setLastFile(path);
          setSheet("saved");
        }
      },
    );
  }
  const status = paired && state.kind !== "error" ? "pending" : state.kind;
  const saveLabel = {
    error: t("保存失败", "Save failed"),
    pending: t("当前操作未保存", "Input not yet saved"),
    saving: t("保存中", "Saving"),
    saved: t("本机已保存", "Saved locally"),
  }[status];
  const blocked = paired || !!busy;
  return (
    <Frame
      shell={shell}
      actions={
        <>
          <span className={"save-label " + status} role="status">
            {status === "saved" ? (
              <CircleCheck />
            ) : status === "saving" ? (
              <FileClock />
            ) : (
              <AlertTriangle />
            )}
            {saveLabel}
          </span>
          <button className="btn" disabled={blocked} onClick={() => setSheet("export")}>
            <Download />
            {t("导出结果", "Export results")}
          </button>
          <button
            className="icon-btn"
            aria-label={t("任务包选项", "Package options")}
            disabled={blocked}
            onClick={() => setSheet("options")}
          >
            <MoreHorizontal />
          </button>
        </>
      }
      trail={
        <div className="worker-id">
          <span className="clip" title={m.participantId}>
            {m.participantId}
          </span>
          <div className="mini-bar" aria-hidden>
            <i style={{ width: (100 * ready) / tasks.length + "%" }} />
          </div>
          <span>
            {ready} / {tasks.length} {t("已定稿", "final")}
          </span>
        </div>
      }
    >
      <section className="task-toolbar">
        <div className="inline compact">
          <button
            className="icon-btn"
            aria-label={t("上一项", "Previous")}
            disabled={blocked || pos === 0}
            onClick={() => act("select", tasks[pos - 1].id)}
          >
            <ChevronLeft />
          </button>
          <button
            className="btn small"
            aria-label={t("任务列表", "Tasks")}
            disabled={blocked}
            onClick={() => setSheet("tasks")}
          >
            <List />
            {pos + 1} / {tasks.length}
          </button>
          <button
            className="icon-btn"
            aria-label={t("下一项", "Next")}
            disabled={blocked || pos === tasks.length - 1}
            onClick={() => act("select", tasks[pos + 1].id)}
          >
            <ChevronRight />
          </button>
        </div>
        <div className="task-target clip">
          {job.space ? (
            <>
              <b>
                {job.space.kind === "doorway" ? t("门洞分房", "Doorway") : t("候选范围", "Scopes")}
              </b>
              <div className="space-tabs">
                {tasks.map((j) => (
                  <button
                    key={j.id}
                    disabled={blocked}
                    aria-pressed={j.id === job.id}
                    title={targetLabel(j)}
                    aria-label={targetLabel(j)}
                    onClick={() => act("select", j.id)}
                  >
                    <span className="clip">{targetLabel(j)}</span>
                    <small>{progress(work.items[j.id], t)}</small>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <b className="clip" title={job.target}>
              {job.target}
            </b>
          )}
          <span className="condition">
            {job.assist ? t("可选规整", "Optional fit") : t("纯手工", "Manual")}
          </span>
          <button className="link" disabled={blocked} onClick={() => setSheet("notice")}>
            <BookOpen />
            {t("任务说明", "Instructions")}
          </button>
          {job.instruction && !job.space && (
            <span className="hint clip" title={job.instruction}>
              {job.instruction}
            </span>
          )}
        </div>
        <div className="actions">
          {draft ? (
            <>
              <SpecialCases
                t={t}
                kind={job.space?.kind}
                draft={draft}
                disabled={blocked || state.kind === "error"}
                report={(report, note) => act("finish", { report, note })}
              />
              {draft.parentId ? (
                <button className="btn quiet" disabled={blocked} onClick={() => setSheet("cancel")}>
                  {t("取消修订", "Discard revision")}
                </button>
              ) : (
                <button className="btn quiet" disabled={blocked} onClick={() => act("skip")}>
                  <SkipForward />
                  {t("暂跳", "Skip")}
                </button>
              )}
              <button
                className="btn primary"
                disabled={blocked || state.kind === "error"}
                onClick={() => setSheet("finish")}
              >
                <CircleCheck />
                {t("检查并定稿", "Review and finalize")}
              </button>
            </>
          ) : (
            <>
              <span className="condition final">{t("已定稿", "Final")}</span>
              <button className="btn" onClick={() => act("revise")}>
                <FilePenLine />
                {t("新建修订", "Revise")} · v{item.revisions.length + 1}
              </button>
            </>
          )}
        </div>
      </section>
      {job.source && (
        <div className="feedback-line">
          <b>{t("返工反馈", "Feedback")}</b>
          <span className="clip" title={job.source.feedback}>
            {job.source.feedback}
          </span>
        </div>
      )}
      {state.kind === "error" && (
        <div className="save-error">
          <span className="clip" title={state.error}>
            {state.error}
          </span>
          <button
            className="btn small"
            onClick={() => {
              dismiss();
              retry();
            }}
          >
            {t("重试", "Retry")}
          </button>
          <button className="btn small" onClick={() => save(true)}>
            {t("另存恢复副本", "Save recovery copy")}
          </button>
        </div>
      )}
      {!draft && version && (
        <div className="final-bar">
          <CircleCheck size={16} />
          <b>{versionLabel(version, item.revisions.length, t)}</b>
          {t(
            "此版本已保存在本机。要交回给发放人，请导出结果。",
            "Saved locally. Export your results to return them to the organizer.",
          )}
          {ready < tasks.length && (
            <button
              className="link"
              onClick={() =>
                act("select", tasks.find((j) => !work.items[j.id].revisions.length)!.id)
              }
            >
              {t("下一待办", "Next pending")}
              <ChevronRight />
            </button>
          )}
        </div>
      )}
      <div className="annotation-surface" inert={!!sheet || !!busy}>
        <Editor
          src={media(job.media.id)}
          space={job.space}
          companionSpace={other?.space}
          companion={sibling?.draft?.drawing.ring ?? sibling?.revisions.at(-1)?.ring}
          axisSource={m.requires.includes(DOOR_AXIS) ? sibling?.revisions.at(-1) : undefined}
          width={job.media.width}
          height={job.media.height}
          lang={lang}
          assist={job.assist}
          level={job.level}
          depth={job.depth && media(job.depth.id)}
          value={drawing}
          onChange={(next) => update({ drawing: next })}
          readOnly={!draft}
          onBusy={setPaired}
        />
      </div>
      {sheet === "finish" && draft && (
        <FinishDialog
          t={t}
          lang={lang}
          space={job.space}
          group={tasks}
          target={targetLabel(job)}
          version={item.revisions.length + 1}
          draft={draft}
          update={update}
          onClose={close}
          finish={() => act("finish")}
        />
      )}
      {(sheet === "tasks" || sheet === "export") && (
        <TaskList
          work={work}
          t={t}
          exporting={sheet === "export"}
          save={() => save(false)}
          onClose={close}
          select={(id) => act("select", id)}
        />
      )}
      {sheet === "saved" && (
        <Modal
          title={t("已导出到本机", "Saved on this computer")}
          onClose={close}
          t={t}
          footer={
            <button className="btn primary" onClick={close}>
              {t("知道了", "Done")}
            </button>
          }
        >
          <div className="stack">
            <p>{lastFile}</p>
            <div className="tip">
              {t(
                "还没有发给项目负责人。请将这个 .panoresult 文件按约定方式发给对方。",
                "The file has not been sent. Return this .panoresult file to your organizer.",
              )}
            </div>
          </div>
        </Modal>
      )}
      {sheet === "options" && (
        <Modal title={t("任务包选项", "Package options")} onClose={close} t={t}>
          <div className="stack">
            <p>
              {m.participantId} · {m.packageId}
            </p>
            <button className="btn" onClick={() => save(true)}>
              <FileClock />
              {t("另存恢复副本", "Save recovery copy")}
            </button>
            <p className="hint">
              {t(
                "需要换电脑时，将副本与原任务包一起带走。恢复副本含在编草稿，请勿当作答卷交回。",
                "Keep the backup with the original package to continue on another PC. It includes drafts and is not your return file.",
              )}
            </p>
            <button className="btn" onClick={() => act("close")}>
              <ArrowLeft />
              {t("关闭任务包", "Close package")}
            </button>
          </div>
        </Modal>
      )}
      {sheet === "notice" && (
        <Modal title={t("任务说明", "Instructions")} t={t} onClose={close}>
          <div className="stack">
            <h3>{targetLabel(job)}</h3>
            {job.space && <p>{job.target}</p>}
            {job.source && <div className="tip warn note-text">{job.source.feedback}</div>}
            {job.instruction && <p className="note-text">{job.instruction}</p>}
            <div className="tip">
              {t(
                "从墙顶拖到墙脚，松开画一对。分两次点时可打开「锁定 X」让上下点同列，精修时横向联动。拖动底部角号改序，或选中角号再指定位置。按住 Shift 拖动画面，滚轮缩放。",
                "Drag from ceiling to floor, or click both points. Lock X keeps them in one column during clicks and edits. Drag a corner number to reorder or select its new position. Shift-drag to pan and scroll to zoom.",
              )}
              <br />
              {job.space?.kind === "doorway"
                ? t(
                    "每侧单独画一圈。先画门槛两端的墙角，上端取房间墙顶，避开门楣。选择这两个相邻角设为封口。看得清选「可见」，有遮挡时选最合理的位置并标「推测」。补齐并闭合后才能定稿。",
                    "Outline each room separately. Mark both ends of the threshold up to the room ceiling above the lintel. Select these two adjacent corners and mark the opening as Visible, or Inferred for your best estimate. Close the outline before finalizing.",
                  )
                : t(
                    "沿同一方向逐角标记，看不清的墙可断开。确认所有角后再闭合轮廓。",
                    "Mark corners in order around the room. You can leave gaps for hidden walls. Close the outline after the last pair.",
                  )}
            </div>
            {job.assist && (
              <p>
                {t(
                  "点「闭合并预览整圈」或「整圈拉直预览」，对照橙色虚线与角点位移，确认后点「采用建议」。需要小幅调整或只调一角时，打开「曼哈顿规整」。采用前请核对短墙、凹口和真实斜墙。",
                  "Use Close & preview or Straighten preview to check the orange outline and corner shifts. Click Apply fit to keep it. Open Manhattan fit for smaller shifts or a single corner. Check short walls, recesses and slanted walls.",
                )}
              </p>
            )}
            <h3>{t("告知", "Notice")}</h3>
            <p className="note-text">{m.notice.text}</p>
          </div>
        </Modal>
      )}
      {sheet === "cancel" && (
        <Modal
          title={t("取消本轮修订？", "Discard this revision?")}
          t={t}
          onClose={close}
          footer={
            <>
              <button className="btn" onClick={close}>
                {t("保留修订", "Keep editing")}
              </button>
              <button className="btn danger" onClick={() => act("cancelRevision")}>
                {t("丢弃本轮修改", "Discard changes")}
              </button>
            </>
          }
        >
          <p>
            {t(
              "已定稿版本会保留，本轮尚未定稿的修改将被丢弃。",
              "The last final version remains. Changes made in this round will be discarded.",
            )}
          </p>
        </Modal>
      )}
    </Frame>
  );
}
createRoot(document.getElementById("root")!).render(<WorkerApp />);
