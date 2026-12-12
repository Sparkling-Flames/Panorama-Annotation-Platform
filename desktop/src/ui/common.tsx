import { useEffect, useState, type ReactNode } from "react";
import { AlertCircle, CheckCircle2, Globe2, LoaderCircle, X } from "lucide-react";
import type { Submission } from "../contracts.ts";
import type { Lang } from "../model.ts";
import { request, thumbnail } from "./bridge.ts";
import "./base.css";

type Role = "project" | "worker";
export type Text = (zh: string, en: string) => string;

export function completionLabel(value: Submission["outcome"], t: Text) {
  return {
    complete: t("完整", "Complete"),
    partial: t("部分", "Partial"),
    unable: t("无法绘制", "Unable to draw"),
  }[value];
}

export function useShell(role: Role) {
  const [lang, setLang] = useState<Lang>(() =>
    localStorage.getItem("language") === "en" ? "en" : "zh",
  );
  const t: Text = (zh, en) => (lang === "zh" ? zh : en);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  useEffect(() => {
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
    document.title =
      "PanoLayout · " + (role === "project" ? t("项目端", "Projects") : t("标注端", "Annotator"));
    localStorage.setItem("language", lang);
    void request("language", lang).catch(report);
  }, [lang, role]);
  useEffect(() => {
    if (!message || message.error) return;
    const timer = setTimeout(() => setMessage(null), 5400);
    return () => clearTimeout(timer);
  }, [message]);
  function report(err: unknown) {
    setMessage({ text: err instanceof Error ? err.message : String(err), error: true });
  }
  function info(text: string) {
    setMessage({ text, error: false });
  }
  async function run(label: string, operation: () => Promise<void>) {
    if (busy) return;
    setBusy(label);
    setMessage(null);
    try {
      await operation();
    } catch (err) {
      report(err);
    } finally {
      setBusy("");
    }
  }
  return {
    role,
    lang,
    setLang,
    t,
    busy,
    run,
    info,
    message,
    report,
    dismiss: () => setMessage(null),
  };
}
export type Shell = ReturnType<typeof useShell>;

export function Thumbnail({ id }: { id: string }) {
  return (
    <img
      className="thumbnail"
      src={thumbnail(id)}
      alt=""
      loading="lazy"
      decoding="async"
      width={56}
      height={28}
    />
  );
}

function Mark({ role }: { role: Role }) {
  return (
    <svg width="32" height="32" viewBox="0 0 36 36" fill="none" aria-hidden>
      <rect width="36" height="36" rx="9" fill={role === "project" ? "#274785" : "#3363ee"} />
      <path
        d="m7 23 11 6 11-6M7 17l11 6 11-6M7 11l11 6 11-6-11-5Z"
        stroke="#f9fcff"
        strokeWidth="1.7"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path d="M7 11v12m11-6v12m11-18v12" stroke="#b1d6ff" strokeWidth="1.6" />
    </svg>
  );
}
export function Frame({
  shell,
  actions,
  trail,
  children,
}: {
  shell: Shell;
  actions?: ReactNode;
  trail?: ReactNode;
  children: ReactNode;
}) {
  const { role, t, lang, setLang, message, busy, dismiss } = shell;
  return (
    <main data-role={role} className="frame">
      <header className="topbar">
        <div className="brand">
          <Mark role={role} />
          <b>PanoLayout</b>
          <span>{role === "project" ? t("项目端", "Projects") : t("标注端", "Annotator")}</span>
        </div>
        {trail}
        <div className="actions">
          {actions}
          <button
            className="btn quiet language"
            aria-label={lang === "zh" ? "English" : "中文"}
            onClick={() => setLang(lang === "zh" ? "en" : "zh")}
          >
            <Globe2 />
            {lang === "zh" ? "EN" : "中文"}
          </button>
        </div>
      </header>
      {children}
      {message && (
        <div
          role={message.error ? "alert" : "status"}
          popover="manual"
          ref={(el) => el?.showPopover?.()}
          className={"toast" + (message.error ? " error" : "")}
        >
          {message.error ? <AlertCircle /> : <CheckCircle2 />}
          <span>{message.text}</span>
          <button className="icon-btn" aria-label={t("关闭提示", "Dismiss")} onClick={dismiss}>
            <X />
          </button>
        </div>
      )}
      {busy && (
        <Overlay busy title={busy}>
          <div className="busybox">
            <LoaderCircle className="spin" />
            {busy}
          </div>
        </Overlay>
      )}
    </main>
  );
}

// Native modal dialogs keep keyboard navigation inside the active layer and restore focus on close.
function showDialog(dialog: HTMLDialogElement | null) {
  if (!dialog) return;
  if (dialog.showModal) dialog.showModal();
  else dialog.open = true;
  dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  return () => dialog.close?.();
}

export function Overlay({
  title,
  busy,
  onClose,
  children,
}: {
  title: string;
  busy?: boolean;
  onClose?: () => void;
  children: ReactNode;
}) {
  return (
    <dialog
      ref={showDialog}
      className={busy ? "veil busy" : "veil"}
      aria-label={title}
      aria-modal
      onCancel={(event) => {
        event.preventDefault();
        onClose?.();
      }}
    >
      {children}
    </dialog>
  );
}

export function Modal({
  title,
  children,
  footer,
  onClose,
  wide = false,
  t,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  wide?: boolean;
  t: Text;
}) {
  return (
    <Overlay title={title} onClose={onClose}>
      <section className={"panel-modal" + (wide ? " wide" : "")}>
        <div className="dialog-heading">
          <h2>{title}</h2>
          <button className="icon-btn" aria-label={t("关闭", "Close")} onClick={onClose}>
            <X />
          </button>
        </div>
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-foot">{footer}</div>}
      </section>
    </Overlay>
  );
}
