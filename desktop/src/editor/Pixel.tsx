import { useLayoutEffect, useRef } from "react";

type Props = {
  label: string;
  value: number;
  size: number;
  min?: number;
  max?: number;
  commit: (normalized: number) => void;
};

// Display rounded pixels, but never round the stored coordinate on focus/blur.
export function Pixel({ label, value, size, min = 0, max = size - 0.01, commit }: Props) {
  const pixels = value * size;
  const rounded = +pixels.toFixed(2);
  const text = String(rounded < min || rounded > max ? pixels : rounded);
  const field = useRef<HTMLInputElement>(null);
  // Changing the reference corner must not silently replace an invalid form entry.
  useLayoutEffect(() => {
    const input = field.current!;
    if (input.validity.customError) input.reportValidity();
    else input.value = text;
  }, [text]);
  function apply(input: HTMLInputElement) {
    // Keep invalid form values visible so the submit action can explain the error.
    if (input.form && !input.validity.valid) return;
    if (input.value !== text && input.validity.valid) commit(input.valueAsNumber / size);
    input.value = text;
  }
  return (
    <input
      ref={field}
      className="pe-pixel"
      aria-label={label}
      title={label + " · " + min + "–" + max + " px ↵"}
      type="number"
      required
      min={Math.min(min, pixels)}
      max={Math.max(max, pixels)}
      step="any"
      defaultValue={text}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        const input = e.currentTarget;
        if (!input.form) return;
        input.setCustomValidity("");
        if (!input.validity.valid) input.setCustomValidity(input.validationMessage);
      }}
      onBlur={(e) => apply(e.currentTarget)}
      onKeyDown={(e) => {
        const input = e.currentTarget;
        if (e.key === "Escape") {
          input.setCustomValidity("");
          input.value = text;
        } else if (e.key === "Enter") {
          e.preventDefault();
          if (!input.reportValidity()) return;
          apply(input);
          input.closest<HTMLElement>(".pe-root")?.focus({ preventScroll: true });
        }
      }}
    />
  );
}
