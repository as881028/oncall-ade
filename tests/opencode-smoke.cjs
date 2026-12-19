// Run with an absolute path to an OpenCode 1.3.0 binary. Synthetic data only.
const fs = require("node:fs"),
  path = require("node:path");
const { spawn } = require("node:child_process"),
  { once } = require("node:events"),
  { randomBytes } = require("node:crypto");
const assert = require("node:assert/strict");
const http = require("node:http");
const exe = process.argv[2];
assert(exe && path.isAbsolute(exe));
// macOS TMPDIR can match the desktop's long-secret filter.
const home = fs.realpathSync(fs.mkdtempSync("/tmp/ade-oc-"));
const work = path.join(home, "work");
fs.mkdirSync(work);
const fixture = http.createServer(async (req, res) => {
  let body = "";
  for await (let chunk of req) body += chunk;
  let p = JSON.parse(body);
  let last = p.messages.at(-1);
  let tool = last.content?.includes("read-file") ? "read" : "question";
  if (!p.stream)
    return res.end(
      JSON.stringify({
        choices: [
          {
            message: { role: "assistant", content: "demo" },
            finish_reason: "stop",
          },
        ],
      }),
    );
  res.writeHead(200, { "content-type": "text/event-stream" });
  let done =
    last.role === "tool" || !p.tools?.some((t) => t.function.name === tool);
  let args =
    tool === "question"
      ? {
          questions: [
            {
              header: "Env",
              question: "Choose environment",
              options: [
                { label: "Stage", description: "fixture" },
                { label: "Prod", description: "fixture" },
              ],
            },
          ],
        }
      : { filePath: home + "/work/opencode.json" };
  let delta = done
    ? { content: "finished" }
    : {
        tool_calls: [
          {
            index: 0,
            id: "call_demo",
            type: "function",
            function: { name: tool, arguments: JSON.stringify(args) },
          },
        ],
      };
  for (let [data, reason] of [
    [delta, null],
    [{}, done ? "stop" : "tool_calls"],
  ])
    res.write(
      "data: " +
        JSON.stringify({
          id: "fixture",
          object: "chat.completion.chunk",
          created: 1,
          model: "fixture",
          choices: [{ index: 0, delta: data, finish_reason: reason }],
        }) +
        "\n\n",
    );
  res.end("data: [DONE]\n\n");
});
async function bind(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}
let server;
async function run() {
  const provider = await bind(fixture);
  const probe = http.createServer();
  const port = await bind(probe);
  await new Promise((r) => probe.close(r));
  const password = randomBytes(24).toString("hex"),
    auth = Buffer.from("opencode:" + password).toString("base64");
  const config = {
    enabled_providers: ["fixture"],
    provider: {
      fixture: {
        npm: "@ai-sdk/openai-compatible",
        name: "fixture",
        options: {
          baseURL: "http://127.0.0.1:" + provider + "/v1",
          apiKey: "demo",
        },
        models: { fixture: { name: "fixture" } },
      },
    },
    model: "fixture/fixture",
    small_model: "fixture/fixture",
    permission: { "*": "deny", question: "allow", read: "ask" },
  };
  fs.writeFileSync(path.join(work, "opencode.json"), JSON.stringify(config));
  server = spawn(
    exe,
    ["serve", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      cwd: work,
      stdio: "inherit",
      env: {
        HOME: home,
        PATH: "/usr/bin:/bin",
        OPENCODE_SERVER_PASSWORD: password,
        OPENCODE_DISABLE_AUTOUPDATE: "1",
        OPENCODE_DISABLE_MODELS_FETCH: "1",
        OPENCODE_DISABLE_DEFAULT_PLUGINS: "1",
      },
    },
  );
  const oc = async (route, body) => {
    const r = await fetch("http://127.0.0.1:" + port + "/" + route, {
      redirect: "error",
      method: body ? "POST" : "GET",
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
      headers: {
        "Content-Type": "application/json",
        Authorization: "Basic " + auth,
      },
    });
    assert(r.ok, route);
    return r.status === 204 ? null : r.json();
  };
  async function wait(fn) {
    for (let i = 0; i < 120; i++) {
      if (await fn()) return;
      await new Promise((r) => setTimeout(r, 125));
    }
    throw Error("fixture timeout");
  }
  await wait(() => oc("global/health").catch(() => false));
  assert.equal((await oc("global/health")).version, "1.3.0");
  const root = await oc("session", { title: "fixture-root" });
  const child = await oc("session", {
    title: "fixture-child",
    parentID: root.id,
  });
  const leaf = await oc("session", {
    title: "fixture-leaf",
    parentID: child.id,
  });
  for (const [s, text] of [
    [leaf, "choose-env"],
    [child, "read-file"],
  ])
    await oc("session/" + s.id + "/prompt_async", {
      parts: [{ type: "text", text }],
    });
  await wait(
    async () =>
      (await oc("question")).length === 1 &&
      (await oc("permission")).length === 1,
  );
  const test = spawn(
    "cargo",
    [
      "test",
      "--offline",
      "--locked",
      "requests::isolated_contract",
      "--",
      "--ignored",
      "--exact",
    ],
    {
      cwd: path.join(__dirname, "../apps/desktop/src-tauri"),
      stdio: "inherit",
      env: {
        ...process.env,
        ADE_OC_ROOTS: JSON.stringify({ [root.id]: "FIXTURE" }),
        ADE_OC_FIXTURE: "sandbox",
        ADE_OC_PORT: String(port),
        ADE_OC_BASIC: auth,
      },
    },
  );
  assert.equal((await once(test, "exit"))[0], 0);
  await wait(async () => !Object.keys(await oc("session/status")).length);
  assert.match(
    JSON.stringify(await oc("session/" + leaf.id + "/message")),
    /finished/,
  );
  console.log("PASS OpenCode nested reply and isolated permission denial");
}
run().finally(async () => {
  if (server?.pid && server.exitCode === null && server.kill())
    await once(server, "exit");
  fixture.close();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});
