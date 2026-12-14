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
  const text = String(+(value * size).toFixed(2));
  function apply(input: HTMLInputElement) {
    if (input.value !== text && input.validity.valid) commit(input.valueAsNumber / size);
    input.value = text;
  }
  return (
    <input
      key={value}
      className="pe-pixel"
      aria-label={label}
      title={label + " · " + min + "–" + max + " px ↵"}
      type="number"
      required
      min={min}
      max={max}
      step="any"
      defaultValue={text}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => apply(e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.currentTarget.value = text;
        else if (e.key === "Enter") {
          e.preventDefault();
          if (e.currentTarget.reportValidity()) apply(e.currentTarget);
        }
      }}
    />
  );
}
