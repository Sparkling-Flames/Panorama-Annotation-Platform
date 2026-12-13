import { useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import { ScanEye } from "lucide-react";
import type { Closure, Lang, Ring } from "../model.ts";
import type { Space } from "../contracts.ts";
import type { Room } from "./projections.ts";
import type { Selection } from "./editing.ts";

export type Common = {
  lang: Lang;
  src: string;
  room: Room;
  proposal?: Room;
  companion?: Room;
  anchors?: Space[];
  selection: Selection | null;
  onSelect: (s: Selection) => void;
};

export const labels = (lang: Lang) => (zh: string, en: string) => (lang === "zh" ? zh : en);

export function PhotoPeek({ t }: { t: ReturnType<typeof labels> }) {
  const [source, setSource] = useState<number | " " | "Enter">();
  const held = source !== undefined;
  const release = () => setSource(undefined);
  const endPointer = (e: { pointerId: number }) => {
    if (source === e.pointerId) release();
  };
  useLayoutEffect(() => {
    if (!held) return;
    window.addEventListener("blur", release);
    return () => window.removeEventListener("blur", release);
  }, [held]);
  const label = t("按住看原图", "Hold for photo");
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className="photo-peek pe-tool"
      aria-pressed={held}
      onPointerDown={(e) => {
        if (held || e.button !== 0) return;
        e.currentTarget.focus({ preventScroll: true });
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setSource(e.pointerId);
      }}
      onPointerUp={endPointer}
      onPointerCancel={endPointer}
      onLostPointerCapture={endPointer}
      onBlur={release}
      onKeyDown={(e) => {
        if (held) {
          e.stopPropagation();
          if (e.key === "Escape") release();
        } else if (!e.repeat && (e.key === " " || e.key === "Enter")) {
          setSource(e.key);
        }
      }}
      onKeyUp={(e) => {
        if (source === e.key) release();
      }}
    >
      <ScanEye /> <span>{label}</span>
    </button>
  );
}

export function evidenceLabel(value: Closure["evidence"], t: ReturnType<typeof labels>) {
  return value === "visible" ? t("可见", "Visible") : t("推测", "Inferred");
}

export function closureText(ring: Ring, t: ReturnType<typeof labels>) {
  const { closure } = ring;
  if (!closure) return;
  const number = (id: string) => ring.pairs.findIndex((p) => p.id === id) + 1;
  return (
    number(closure.from) + "–" + number(closure.to) + " · " + evidenceLabel(closure.evidence, t)
  );
}

export function useMeasure(ref: RefObject<Element | null>) {
  const [size, setSize] = useState({ width: 1, height: 1 });
  useLayoutEffect(() => {
    const element = ref.current!;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      if (width > 0 && height > 0) setSize({ width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

type ToolProps = {
  label: string;
  children: ReactNode;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  hint?: string;
  kind?: string;
};

export function Tool({ label, children, onClick, active, disabled, hint, kind = "" }: ToolProps) {
  return (
    <button
      type="button"
      className={"pe-tool " + kind}
      aria-label={label}
      title={hint ? label + " · " + hint : label}
      aria-pressed={active}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}
