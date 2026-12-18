import { service } from "../services/feedback/server.mjs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
const key = randomBytes(32).toString("hex");
const server = service(":memory:", new Map([["Bearer " + key, "demo"]]));
// Reject just the first delivery. Do not depend on WebView startup speed.
let rejected = 0;
const handle = server.listeners("request")[0];
server.removeListener("request", handle);
server.on("request", (req, res) => {
  if (req.method === "POST" && !rejected) {
    rejected++;
    req.resume();
    res.writeHead(503).end();
    return;
  }
  return handle(req, res);
});
server.listen(47831, "127.0.0.1");
await once(server, "listening");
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
  assert.equal((await exit)[0], 0);
  assert.equal(rejected, 1);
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
