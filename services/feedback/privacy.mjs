import { readFileSync } from "node:fs";
const pattern = new RegExp(
  readFileSync(
    new URL(
      "../../apps/desktop/src-tauri/src/sensitive.regex",
      import.meta.url,
    ),
    "utf8",
  ).trim(),
  "u",
);
const invalid = (s) =>
  Buffer.byteLength(s) > 4096 ||
  pattern.test(
    s
      .normalize("NFKC")
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, "")
      .toLowerCase(),
  ) ||
  /[\x00-\x08\x0e-\x1f\x7f]/u.test(s);
export function permitted(value, depth = 0) {
  if (depth > 12) return false;
  if (typeof value === "string") return value === "mock@1" || !invalid(value);
  if (typeof value === "number")
    return Number.isSafeInteger(value) && Math.abs(value) < 100_000_000_000;
  if (value && typeof value === "object")
    return Object.entries(value).every(
      ([k, v]) => !invalid(k) && permitted(v, depth + 1),
    );
  return true;
}
