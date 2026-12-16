import { useEffect, useState } from "react";
import { ArrowUpRight, Clock3, Database, FolderOpen, X } from "lucide-react";
import type { Settings } from "../storage/library.ts";
import type { Usage } from "../storage/snapshots.ts";
import { Modal, type Shell } from "./common.tsx";
import { request } from "./bridge.ts";
import "./storage.css";

function useLibrary(shell: Shell) {
  const [library, set] = useState<Settings>();
  useEffect(() => {
    void request<Settings>("library").then(set, shell.report);
  }, []);
  function update(action: string, path?: string) {
    void shell.run(shell.t("更新目录", "Updating folders"), async () =>
      set(await request<Settings>(action, path)),
    );
  }
  return { library, update };
}

export function RecentProjects({ shell, open }: { shell: Shell; open: (path: string) => void }) {
  const { t } = shell;
  const { library, update } = useLibrary(shell);
  if (!library?.recent.length) return null;
  return (
    <section className="recent-projects">
      <h3>
        <Clock3 size={17} />
        {t("最近项目", "Recent projects")}
      </h3>
      <div className="recent-grid">
        {library.recent.map((path) => {
          const name = path
            .split(/[\\/]/)
            .at(-1)!
            .replace(/\.panoproj$/i, "");
          const remove = t("从最近项目移除", "Remove from recent projects");
          return (
            <div key={path} className="recent-tile">
              <button className="recent-open" onClick={() => open(path)} title={path}>
                <Database size={21} />
                <span className="clip">
                  <b>{name}</b>
                  <small className="clip">{path}</small>
                </span>
                <ArrowUpRight size={17} />
              </button>
              <button
                className="icon-btn"
                title={remove}
                aria-label={remove + " " + name}
                onClick={() => update("forget", path)}
              >
                <X size={15} />
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function size(n: number) {
  if (n < 1024) return n + " B";
  return n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(2) + " MB";
}

export function Storage({
  shell,
  path,
  close,
}: {
  shell: Shell;
  path?: string;
  close: () => void;
}) {
  const { t, run, lang } = shell;
  const { library, update } = useLibrary(shell);
  const [usage, setUsage] = useState<Usage>();
  const [error, setError] = useState("");
  const root = library?.root;
  useEffect(() => {
    if (!path || !root) return;
    let current = true;
    setUsage(undefined);
    setError("");
    void request<Usage>("storage").then(
      (value) => {
        if (current) setUsage(value);
      },
      (err) => {
        if (current) setError(String(err));
      },
    );
    return () => {
      current = false;
    };
  }, [root, path]);
  const restore = (file?: string) =>
    void run(t("核验备份", "Checking backup"), async () => {
      const result = await request<{ restored: string } | undefined>(
        file ? "restoreCopy" : "recover",
        file,
      );
      if (result) {
        close();
        shell.info(
          t("已另存，可用「打开项目」打开 ", "Open the restored copy at ") + result.restored,
        );
      }
    });
  const total = usage?.snapshots.reduce((sum, item) => sum + item.bytes, 0) ?? 0;
  return (
    <Modal title={t("存储管理", "Storage")} t={t} onClose={close} wide>
      <div className="storage-info">
        <div className="storage-head">
          <h3>{t("本机数据目录", "Local data folder")}</h3>
          <button
            className="link"
            onClick={() =>
              void run(t("打开目录", "Opening folder"), () => request<void>("showRoot"))
            }
          >
            <FolderOpen size={16} />
            {t("打开目录", "Open folder")}
          </button>
          <button className="btn" onClick={() => update("setRoot")}>
            {t("更改目录", "Change folder")}
          </button>
        </div>
        <code>{root}</code>
        <p>
          {t(
            "新建项目默认存在这里。发放、回收、导出和备份分别使用 01 至 04 子目录。更改目录不会搬移已有文件。",
            "New projects default here. Subfolders 01–04 hold outgoing packages, returns, exports and backups. Existing files stay in place.",
          )}
        </p>
        {path && (
          <>
            <h3>
              {t("当前项目", "Current project")}
              {usage && " · " + size(usage.total)}
            </h3>
            <code>{path}</code>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {usage && (
          <>
            <div className="storage-breakdown">
              <span>
                {t("原图和深度图", "Images and depth maps")}
                <b>{size(usage.images)}</b>
              </span>
              <span>
                {t("标注及版本", "Responses & versions")}
                <b>{size(usage.responses)}</b>
              </span>
              <span>
                {t("发放及复核记录", "Assignments & reviews")}
                <b>{size(usage.history)}</b>
              </span>
              <span>
                {t("自动备份", "Snapshots")}
                <b>{size(total)}</b>
              </span>
            </div>
            <p>
              {t(
                "项目内各项按内容估算，文件总量含数据库开销。自动备份另计。",
                "Content estimates exclude database overhead. Backups are separate.",
              )}
            </p>
          </>
        )}
        <div className="storage-head">
          <h3>{t("自动备份", "Automatic backups")}</h3>
          <button className="btn" onClick={() => restore()}>
            {t("选择备份恢复", "Recover from file")}
          </button>
        </div>
        <p>
          {t(
            "项目内容更改后自动保存，当前目录每个项目保留最近 5 份。恢复时另存为新文件。手动备份单独保留。",
            "Each change saves a snapshot. The latest five per project are kept here. Recovery creates a new file. Manual backups are separate.",
          )}
        </p>
        {usage && (
          <>
            <code>{usage.folder}</code>
            {usage.snapshots.map((item) => (
              <div className="snapshot-row" key={item.file}>
                <time>
                  {new Date(item.modified).toLocaleString(lang === "zh" ? "zh-CN" : "en-GB")}
                </time>
                <span>{size(item.bytes)}</span>
                <button className="link" onClick={() => restore(item.file)}>
                  {t("另存恢复副本", "Restore a copy")}
                </button>
              </div>
            ))}
            {!usage.snapshots.length && (
              <p>
                {t("此目录暂无当前项目的自动备份。", "No snapshots for this project here yet.")}
              </p>
            )}
          </>
        )}
        {!path && (
          <p>
            {t(
              "打开项目后可查看用量和版本。原项目打不开时，可直接选择 .panosnapshot 文件恢复。",
              "Open a project for usage and history, or recover a .panosnapshot directly.",
            )}
          </p>
        )}
      </div>
    </Modal>
  );
}
