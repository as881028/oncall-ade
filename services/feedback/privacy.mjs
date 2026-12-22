// Only representation limits are shared with the desktop. Event structure
// and authorization are enforced by the feedback service.
const invalid = (s) =>
  Buffer.byteLength(s) > 4096 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(s);
export function permitted(value, depth = 0) {
  if (depth > 12) return false;
  if (typeof value === "string") return !invalid(value);
  if (typeof value === "number")
    return Number.isSafeInteger(value) && Math.abs(value) < 100_000_000_000;
  if (value && typeof value === "object")
    return Object.entries(value).every(
      ([k, v]) => !invalid(k) && permitted(v, depth + 1),
    );
  return true;
}
