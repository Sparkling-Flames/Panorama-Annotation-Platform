// These checks run on both the local work store and files supplied by other people.
// Report a field location without putting private answer contents in an error.
export function check(
  condition: unknown,
  path: string,
  message = "字段无效 / Invalid field",
): asserts condition {
  if (!condition) throw new Error(`${message} (${path})`);
}

export function shape<T extends object>(value: unknown, keys: string, path: string): T {
  check(value !== null && typeof value === "object" && !Array.isArray(value), path);
  const allowed = keys.split(" ");
  for (const key of Object.keys(value)) {
    check(allowed.includes(key), path + "." + key, "含未声明的字段 / Unexpected field");
  }
  return value as T;
}

export function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function participantCode(value: unknown): value is string {
  return (
    text(value) &&
    value === value.trim() &&
    value.length <= 64 &&
    !/[<>:"/\\|?*\x00-\x1f\x7f]/.test(value)
  );
}

export function id(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[A-Za-z0-9_-]+$/.test(value) &&
    value !== "__proto__" &&
    value !== "constructor" &&
    value !== "prototype"
  );
}

export function timestamp(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value))
    return false;
  const d = new Date(value);
  return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 19) === value.slice(0, 19);
}

export function counter(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

export const incompatible =
  "版本或功能不兼容，请使用匹配的程序 / Unsupported version or capability. Use a compatible app.";
