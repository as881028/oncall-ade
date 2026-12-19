// Disposable native lab. Only synthetic traffic on IPv4 loopback.
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { spawn } = require("node:child_process"),
  { once } = require("node:events"),
  { randomBytes } = require("node:crypto");
const http = require("node:http"),
  assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const root = path.resolve(process.argv[2] || "lab-tools");
const kuma = path.join(root, "uptime-kuma-2.5.13");
const { io } = require(path.join(kuma, "node_modules/socket.io-client"));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "ade-sources-"));
const host = "127.0.0.1",
  base = (p) => "http://" + host + ":" + p;
const processes = [],
  pw = () => randomBytes(24).toString("hex") + "aB!";
const kp = pw(),
  gp = pw(),
  basic = (user, pass) =>
    "Basic " + Buffer.from(user + ":" + pass).toString("base64");
let last429 = 0,
  resumed = 0,
  offline = false,
  socket,
  down = false,
  assigned = false,
  queue = 2,
  limited = false,
  wrong = 0,
  checks = 0;
const service = http.createServer((req, res) => {
  const u = new URL(req.url, "http://localhost");
  if (req.method !== "GET") {
    wrong++;
    res.writeHead(405);
    return res.end();
  }
  if (u.pathname === "/health") {
    checks++;
    res.writeHead(down ? 503 : 200);
    return res.end(down ? "unavailable" : "ok");
  }
  if (u.pathname === "/metrics") {
    if (offline) {
      res.writeHead(503);
      return res.end();
    }
    res.setHeader("Content-Type", "text/plain; version=0.0.4");
    return res.end('ade_runner_queue{pool="lab"} ' + queue + "\n");
  }
  if (
    u.pathname === "/rest/api/3/search/jql" &&
    u.searchParams.get("jql") ===
      "project = LAB AND assignee = currentUser() AND resolution = Unresolved" &&
    req.headers.authorization === basic("fixture", jp)
  ) {
    if (last429 && !resumed) resumed = Date.now();
    if (limited) {
      last429 = Date.now();
      res.writeHead(429, { "Retry-After": "2" });
      return res.end();
    }
    res.setHeader("Content-Type", "application/json");
    return res.end(
      JSON.stringify({
        isLast: true,
        issues: assigned
          ? [
              {
                id: "101",
                key: "LAB-101",
                fields: {
                  summary: "付款 API 回報服務異常",
                  assignee: { accountId: "lab-user" },
                  status: { name: "Open" },
                },
              },
            ]
          : [],
      }),
    );
  }
  wrong++;
  res.writeHead(404);
  res.end();
});
const jp = pw();
async function listen(s) {
  s.listen(0, host);
  await once(s, "listening");
  return s.address().port;
}
async function port() {
  const s = http.createServer();
  const n = await listen(s);
  await new Promise((r) => s.close(r));
  return n;
}
function launch(name, exe, args, cwd, extra = {}) {
  const opts = {
    cwd,
    env: { HOME: home, PATH: "/usr/bin:/bin", TZ: "UTC", ...extra },
  };
  const child = spawn(exe, args, {
    ...opts,
    stdio: ["ignore", "pipe", "pipe"],
  });
  processes.push(child);
  child.log = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (b) => {
      child.log = (child.log + b).slice(-5000);
    });
  child.on("error", () => (child.failed = true));
  child.label = name;
  return child;
}
async function wait(label, fn, ms = 30000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const dead = processes.find(
      (c) => !c.finished && (c.failed || c.exitCode !== null || c.signalCode),
    );
    if (dead) throw Error(dead.label + " exited while waiting for " + label);
    if (await fn()) return;
    await delay(350);
  }
  throw Error("timeout waiting for " + label);
}
function get(url, auth) {
  return fetch(url, {
    redirect: "error",
    headers: auth ? { Authorization: auth } : {},
    signal: AbortSignal.timeout(3000),
  });
}
function startDashboard(p, g, m) {
  const grafana = path.join(root, "grafana");
  const prov = path.join(home, "provisioning");
  for (const dir of [
    "datasources",
    "plugins",
    "alerting",
    "dashboards",
    "notifiers",
  ])
    fs.mkdirSync(path.join(prov, dir), { recursive: true });
  fs.writeFileSync(
    path.join(prov, "datasources/lab.yaml"),
    `apiVersion: 1
datasources:
  - name: ADE
    uid: ade
    type: prometheus
    access: proxy
    url: ${base(m)}
    isDefault: true
    editable: false
`,
  );
  fs.writeFileSync(
    path.join(home, "prom.yml"),
    `global:
  scrape_interval: 1s
  scrape_timeout: 900ms
scrape_configs:
  - job_name: ade
    static_configs:
      - targets: ["127.0.0.1:${p}"]
`,
  );
  launch(
    "Prometheus",
    path.join(root, "prom/prometheus"),
    [
      "--web.listen-address=" + host + ":" + m,
      "--config.file=prom.yml",
      "--storage.tsdb.path=metrics",
    ],
    home,
  );
  launch(
    "Grafana",
    path.join(grafana, "bin/grafana"),
    ["server", "--homepath", grafana],
    home,
    {
      GF_SERVER_HTTP_ADDR: host,
      GF_SERVER_HTTP_PORT: g,
      GF_SECURITY_ADMIN_PASSWORD: gp,
      GF_ANALYTICS_REPORTING_ENABLED: "false",
      GF_ANALYTICS_CHECK_FOR_UPDATES: "false",
      GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES: "false",
      GF_PLUGINS_PREINSTALL_DISABLED: "true",
      GF_PATHS_DATA: home + "/data",
      GF_PATHS_LOGS: home + "/logs",
      GF_PATHS_PLUGINS: home + "/plugins",
      GF_PATHS_PROVISIONING: prov,
    },
  );
}
const kumaOnly = process.env.ADE_KUMA_LAB === "1";
async function run() {
  const p = await listen(service),
    k = await port(),
    g = await port(),
    m = await port();
  if (!kumaOnly) startDashboard(p, g, m);
  const kumaServer = launch("Kuma", process.execPath, ["server/server.js"], kuma, {
    DATA_DIR: home + "/kuma/",
    UPTIME_KUMA_HOST: host,
    UPTIME_KUMA_PORT: k,
    UPTIME_KUMA_DB_TYPE: "sqlite",
    HTTPS_PROXY: "http://127.0.0.1:1",
    NO_PROXY: host,
  });
  await wait("Kuma", () =>
    get(base(k) + "/robots.txt")
      .then((r) => r.ok)
      .catch(() => false),
  );
  socket = io(base(k), {
    transports: ["websocket"],
    reconnection: false,
    extraHeaders: { Origin: base(k) },
  });
  await wait("socket", () => socket.connected);
  const send = async (name, ...args) => {
    const ack = await socket.timeout(8000).emitWithAck(name, ...args);
    if (!ack.ok) throw Error(name + " " + ack.msg);
    return ack;
  };
  await send("setup", "ade", kp);
  await send("login", { username: "ade", password: kp });
  let beat;
  socket.on("heartbeat", (b) => {
    if (b.monitorID === 1) beat = b;
  });
  const added = await send("add", {
    type: "http",
    name: "ade-payment",
    url: base(p) + "/health",
    interval: 2,
    retryInterval: 2,
    timeout: 1,
    maxretries: 0,
    active: true,
    method: "GET",
    accepted_statuscodes: ["200-299"],
    notificationIDList: {},
    conditions: [],
    kafkaProducerBrokers: [],
    kafkaProducerSaslOptions: {},
    rabbitmqNodes: [],
  });
  assert.equal(added.monitorID, 1);
  if (!kumaOnly) await wait("Grafana", () =>
    get(base(g) + "/api/health")
      .then((r) => r.ok)
      .catch(() => false),
  );
  const gf =
    base(g) +
    "/api/datasources/proxy/uid/ade/api/v1/query?query=" +
    encodeURIComponent('ade_runner_queue{job="ade",pool="lab"}[6s]');

  const cfg = {
    service: p,
    kuma: k,
    grafana: g,
    grafana_auth: basic("admin", gp),
    jira_auth: basic("fixture", jp),
    kuma_auth: basic("ade", kp),
  };
  await wait("first heartbeat", () => beat?.status === 1);
  if (!kumaOnly) await wait("Prometheus via Grafana", async () => {
    const r = await get(gf, cfg.grafana_auth);
    return r.ok && (await r.json()).data.result[0]?.values.at(-1)[1] === "2";
  });
  const app = launch(
    "ADE",
    path.resolve(
      process.argv[3] ||
        path.join(
          __dirname,
          "../../apps/desktop/src-tauri/target/debug/oncall-ade",
        ),
    ),
    [],
    home,
    {
      ...Object.fromEntries(
        [
          "DISPLAY",
          "WAYLAND_DISPLAY",
          "XDG_RUNTIME_DIR",
          "XAUTHORITY",
          "DBUS_SESSION_BUS_ADDRESS",
        ]
          .filter((k) => process.env[k])
          .map((k) => [k, process.env[k]]),
      ),
      ADE_TEST_HOME: home + "/desktop",
      ...(kumaOnly ? {
        HOME: process.env.HOME, ADE_PREVIEW_TEST:"1", ADE_MODEL_TEST:"1",
        ADE_KUMA_PORT: String(k), ADE_KUMA_AUTH: cfg.kuma_auth, ADE_KUMA_INTERVAL:"1",
      } : { ADE_SOURCE_LAB: JSON.stringify(cfg) }),
      ADE_TEST_VISIBLE: process.env.ADE_TEST_VISIBLE === "1" ? "1" : "0",
    },
  );
  const start = Date.now();
  async function rendered(i, description) {
    await wait(description, () => app.log.includes("ADE rendered " + i), kumaOnly ? 90000 : 30000);
    console.log(
      "PASS",
      ((Date.now() - start) / 1000).toFixed(1) + "s",
      description,
    );
  }
  if (kumaOnly) {
    await rendered(10, "Kuma inventory and initial UP in desktop");
    down = true;
    await rendered(11, "DOWN, local monitor agent returned evidence");
    assert.equal(beat.status, 0);
    assert.match(beat.msg, /503/);
    const first = checks;
    await wait("repeated failure", () => checks >= first + 2);
    kumaServer.kill("SIGSTOP");
    try {
      await rendered(12, "Kuma timeout, incident remains open");
    } finally {
      kumaServer.kill("SIGCONT");
    }
    down = false;
    app.finished = true;
    await rendered(13, "UP, recovery in chat");
    await wait("desktop exit", () => app.exitCode !== null);
    assert.equal(app.exitCode, 0);
    assert.equal(beat.status, 1);
    assert.match(beat.msg, /200/);
    const {DatabaseSync} = require("node:sqlite");
    const db = new DatabaseSync(path.join(home,"desktop","kuma-" + k + ".sqlite"),{readOnly:true});
    const rows = db.prepare("SELECT body FROM cases").all();
    assert.equal(rows.length, 1);
    const c = JSON.parse(rows[0].body);
    assert.ok(c.closed && c.alert && c.kuma_id === 1);
    const s = c.sessions.standard;
    assert.equal(s.state, "done");
    assert.equal(s.generation, 1);
    assert.equal(s.turns.length, 1);
    assert.equal(s.model,"Qwen 2.5 7B");
    assert.match(s.turns[0].evidence.join(" "), /Uptime Kuma.*ade-payment.*異常/);
    assert.doesNotMatch(rows[0].body, /GitLab|Harbor|127\.0\.0\.1/);
    const raw = db.prepare("SELECT data FROM workspace").get().data;
    assert.ok(!raw.includes(kp) && !raw.includes(cfg.kuma_auth));
    assert.equal(JSON.parse(raw).notices.filter(s=>s.includes("已恢復")).length,1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM outbox").get().n,0);
    db.close();
    assert.equal(wrong,0);
    console.log("PASS " + checks + " probes, one incident, one local investigation, one recovery");
    return;
  }
  await rendered(0, "Kuma up, Grafana queue 2");
  queue = 42;
  await rendered(1, "Runner queue 42 without a Jira issue");
  down = true;
  await rendered(2, "Kuma down");
  assert.equal(beat.status, 0);
  assert.match(beat.msg, /503/);
  assigned = true;
  await rendered(3, "Jira mock assignment LAB-101 with outage reply");
  limited = true;
  await rendered(4, "Jira 429 preserved assignment");
  limited = false;
  await rendered(5, "Jira resumed without duplicate");
  assert(resumed - last429 >= 2000);
  offline = true;
  await rendered(6, "Exporter unavailable, stale queue unknown");
  offline = false;
  queue = 3;
  down = false;
  app.finished = true;
  await rendered(7, "Kuma recovered, Grafana queue 3");
  assert.equal(beat.status, 1);
  assert.match(beat.msg, /200/);
  await wait("desktop exit", () => app.exitCode !== null);
  assert.equal(app.exitCode, 0);
  assert.match(app.log, /ADE smoke passed/);
  assert.equal(wrong, 0);
  assert(checks >= 3);
  console.log(
    "PASS " + checks + " HTTP probes, no unexpected fixture requests",
  );
}
async function stop() {
  socket?.disconnect();
  service.close();
  service.closeAllConnections();
  await Promise.all(
    processes.map(async (c) => {
      if (!c.pid || c.exitCode !== null || c.signalCode) return;
      const ended = once(c, "exit");
      c.kill();
      const h = setTimeout(() => c.kill("SIGKILL"), 5000);
      await ended;
      clearTimeout(h);
    }),
  );
  fs.rmSync(home, { recursive: true, force: true });
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => stop().then(() => process.exit(1)));
run()
  .catch((e) => {
    console.error(e.message);
    for (const c of processes)
      console.error(c.label, c.exitCode ?? c.signalCode ?? "running");
    process.exitCode = 1;
  })
  .finally(stop);
