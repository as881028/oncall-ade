import { service } from "../services/feedback/server.mjs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
const key = randomBytes(32).toString("hex");
const server = service(":memory:", new Map([["Bearer " + key, "demo"]]));
const child = spawn(
  process.execPath,
  [fileURLToPath(new URL("./desktop-smoke.cjs", import.meta.url))],
  {
    stdio: "inherit",
    env: { ...process.env, ADE_DEMO_KEY: key, ADE_TEST_FEEDBACK: "1" },
  },
);
const exit = once(child, "exit");
try {
  // Miss the first upload window and verify that the following attempt drains the queue.
  await new Promise((resolve) => setTimeout(resolve, 6500));
  server.listen(47831, "127.0.0.1");
  await once(server, "listening");
  assert.equal((await exit)[0], 0);
  const res = await fetch("http://127.0.0.1:47831/v1/records", {
    headers: { Authorization: "Bearer " + key },
  });
  const { events } = await res.json();
  assert.equal(events.filter((e) => e.kind === "comparison").length, 1);
  assert.equal(events.filter((e) => e.kind === "analysis").length, 4);
  console.log("PASS desktop → local service → history");
} finally {
  server.close();
}
