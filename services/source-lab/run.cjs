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
  // The adapter rejects future evidence. Start before any local registration.
  revision = new Date(Date.now() - 60_000).toISOString(),
  oncallActivity,
  jiraPolls = 0,
  queue = 2,
  limited = false,
  wrong = 0,
  checks = 0;
// Expose only the changes since the immediately preceding revision. A skipped
// poll cannot safely treat this as a complete history back to an older version.
const comments = {operator:0, reporter:0};
const labActors = new Map([["lab-user","operator"], ["lab-reporter","reporter"]]);
const commentReads = [];
const commentBody = "送出付款後畫面仍停在轉圈。\n畫面顯示 <b>結帳重試</b>。";
function updateTicket(...actors) {
  for (const actor of actors) {
    const role = labActors.get(actor);
    if (role) comments[role]++;
  }
  const from = revision;
  revision = new Date(Math.max(Date.now(), Date.parse(from) + 1)).toISOString();
  oncallActivity = actors.length ? {
    from, through: revision, complete: true,
    events: actors.map(actor => ({
      kind: "comment_added", actor, public: true, verifiedActor: labActors.has(actor), created: revision,
    })),
  } : undefined;
}
const service = http.createServer((req, res) => {
  const u = new URL(req.url, "http://localhost");
  if (req.method !== "GET") {
    wrong++;
    res.writeHead(405);
    return res.end();
  }
  if (shared && u.pathname === "/observations") {
    const items = [{origin:"Harbor",id:"REL-4827",title:"發布映像讀取失敗",env:"stage",service:"registry",symptom:"release",evidence:"發布 418 下載 release-42 時收到 HTTP 403，尚未部署。"}];
    if (runnerReport) items.push({origin:"GitLab",id:"CI-3142",title:"Runner 工作等待中",env:"lab",service:"runner",symptom:"backlog",evidence:"lab 池有建置工作 Pending，等待可用 Runner。"});
    return res.end(JSON.stringify(items));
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
  const preview = shared && u.pathname === "/oncall/jira/LAB-101/public-comment" && !u.search;
  const search = u.pathname === "/rest/api/3/search/jql" &&
    u.searchParams.get("jql") === "project = LAB AND assignee = currentUser() AND resolution = Unresolved";
  if (preview) commentReads.push(jiraPolls);
  if ((preview || search) && req.headers.authorization === basic("fixture", jp)) {
    if (search && last429 && !resumed) resumed = Date.now();
    if (limited) {
      if (search) last429 = Date.now();
      res.writeHead(429, { "Retry-After": "2" });
      return res.end();
    }
    let activity = u.searchParams.get("expand") === "oncallActivity" ? oncallActivity : undefined;
    if (preview) {
      if (offline || !assigned || !oncallActivity?.complete) {
        res.writeHead(offline ? 503 : 404);
        return res.end();
      }
      // Preserve the same snapshot for polling. Never attach text to the
      // operator's own event, even if it is last and shares the timestamp.
      activity = structuredClone(oncallActivity);
      const latest = activity.events.findLast(e => e.kind === "comment_added" && e.public &&
        e.verifiedActor && labActors.get(e.actor) === "reporter");
      if (!latest) {
        res.writeHead(404);
        return res.end();
      }
      latest.body = commentBody;
    } else {
      jiraPolls++;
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
                oncallActivity: activity,
                fields: {
                  summary: "付款 API 回報服務異常",
                  updated: preview || u.searchParams.get("fields")?.split(",").includes("updated") ? revision : undefined,
                  service:"ade-payment",environment:"lab",symptom:"availability",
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
const interactive = process.env.ADE_SHARED_LAB === "interactive";
const shared = interactive || process.env.ADE_SHARED_LAB === "1";
let runnerReport=false;
const kumaOnly = !shared && process.env.ADE_KUMA_LAB === "1";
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
          ...(interactive ? ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "ADE_PROFILE"] : []),
          "DISPLAY",
          "WAYLAND_DISPLAY",
          "XDG_RUNTIME_DIR",
          "XAUTHORITY",
          "DBUS_SESSION_BUS_ADDRESS",
        ]
          .filter((k) => process.env[k])
          .map((k) => [k, process.env[k]]),
      ),
      ...(interactive ? {} : {ADE_TEST_HOME: home + "/desktop"}),
      ...(kumaOnly || shared ? {
        ...(shared ? {ADE_WORKSPACE_SOURCES: JSON.stringify({service:p, grafana:g, jira_auth:cfg.jira_auth, grafana_auth:cfg.grafana_auth})} : {}),
        HOME: interactive ? process.env.HOME : home, ADE_PREVIEW_TEST:"1", ADE_PLATFORM_TEST:"1",
        ADE_KUMA_PORT: String(k), ADE_KUMA_AUTH: cfg.kuma_auth, ...(interactive ? {} : {ADE_KUMA_INTERVAL:"1"}),
      } : { ADE_SOURCE_LAB: JSON.stringify(cfg) }),
      ADE_TEST_VISIBLE: process.env.ADE_TEST_VISIBLE === "1" ? "1" : "0",
    },
  );
  const start = Date.now();
  async function rendered(i, description) {
    await wait(description, () => app.log.includes("ADE rendered " + i), kumaOnly || shared ? 90000 : 30000);
    console.log(
      "PASS",
      ((Date.now() - start) / 1000).toFixed(1) + "s",
      description,
    );
  }
  if (interactive) {
    console.log("共用工作區已啟動。依個人設定巡檢，輸入 down、jira、queue、gitlab、up 控制本機測試來源。完全結束桌面程式後停止服務。");
    console.log("Jira 更新可用 update（僅時間）、self-comment（本人留言）、mixed-comment（報單人與本人先後留言）。");
    const commands = require("node:readline").createInterface({input:process.stdin});
    commands.on("line",line=>{
      switch(line.trim()){
        case "down": down=true; break;
        case "jira": assigned=true; break;
        case "update": updateTicket(); break;
        case "self-comment": updateTicket("lab-user"); break;
        case "mixed-comment": updateTicket("lab-reporter", "lab-user"); break;
        case "queue": queue=42; break;
        case "gitlab": runnerReport=true; break;
        case "up": down=false;queue=3; break;
        default: console.log("down / jira / queue / gitlab / up / update / self-comment / mixed-comment"); return;
      }
      console.log("來源已更新，請等待下一次巡檢。");
    });
    await once(app,"exit");
    commands.close();
    assert.equal(app.exitCode,0);
    return;
  }
  if (shared) {
    await rendered(20, "Shared workspace ready, Harbor evidence");
    down=true;
    await rendered(21, "Payment DOWN, investigation and observation enabled");
    assert.equal(beat.status,0);
    assigned=true;
    await rendered(22, "Late Jira report linked, alert returned to operator");
    queue=42;
    await rendered(23, "Independent Grafana queue alert");
    runnerReport=true;
    await rendered(24, "GitLab joined the queue incident");
    limited=true;
    await wait("Jira 429",()=>last429>0);
    limited=false;
    await wait("Jira resumed",()=>resumed>0);
    assert(resumed-last429>=2000);
    console.log("PASS Jira Retry-After respected, " + (resumed-last429) + "ms");
    await delay(2400);
    limited=true;
    const firstLimit=last429;
    await wait("Jira gap before recovery",()=>last429>firstLimit);
    down=false;
    queue=3;
    app.finished=true;
    await rendered(25, "Two recoveries with incomplete sources, no review invitation");
    limited=false;
    await rendered(26, "Two correlated tickets, operator confirmation and draft in recovery");
    limited=true;
    await rendered(27, "New source gap withdraws draft and return list entry, operator views invalidation without clearing unread");
    limited=false;
    await rendered(28, "Sources restored, second inline update returns to linked review, fresh confirmation required");
    await rendered(29, "Explicit Jira follow-up via correlation worker");
    await rendered(30, "Editable draft with scheduled checks, operator has not recorded a reply");
    updateTicket("lab-user");
    await rendered(31, "Own comment moved linked draft to reply confirmation, preserved edits, explicit 15 minute follow-up removed entry");
    const previous=jiraPolls;
    await wait("unchanged Jira refresh",()=>jiraPolls>previous);
    updateTicket("lab-user");
    await rendered(32, "New Jira comment invalidates both timing editors, preserving the follow-up, unread state and draft");
    await rendered(33, "Repeated Jira poll keeps the same follow-up without redispatch");
    const previousLimit=last429;
    limited=true;
    await wait("Jira 429 during the follow-up",()=>last429>previousLimit);
    await rendered(35, "Desktop shows the Jira gap and retains the previous follow-up");
    const pollsBeforeRecovery=jiraPolls;
    // A check based only on the last actor would miss the reporter's comment.
    updateTicket("lab-reporter", "lab-user");
    // Deny another request with the new revision already present. The client
    // must not see these comments until the first successful recovery poll.
    const limitBeforeRetry=last429;
    await wait("Jira rejecting the mixed revision",()=>last429>limitBeforeRetry);
    assert.equal(jiraPolls,pollsBeforeRecovery);
    limited=false;
    await rendered(34, "Mixed comments with same title and operator last return Jira to attention");
    assert.ok(jiraPolls>pollsBeforeRecovery);
    assert.equal(commentReads.length,0,"Premature comment fetch");
    await wait("desktop exit",()=>app.exitCode!==null);
    assert.equal(app.exitCode,0,app.log.match(/ADE smoke failed:.*/)?.[0]);
    assert.match(app.log,/ADE rendered 36\b/);
    assert.match(app.log,/ADE rendered 37\b/);
    assert.match(app.log,/ADE rendered 38\b/);
    assert.match(app.log,/ADE rendered 39\b/);
    assert.match(app.log,/ADE rendered 40\b/);
    assert.equal(commentReads.length,3);
    assert.ok(commentReads[1] > commentReads[0], "No successful Jira poll between previews");
    assert.ok(!JSON.stringify(oncallActivity).includes("結帳重試"));
    assert.ok(jiraPolls >= pollsBeforeRecovery + 2);
    const {DatabaseSync}=require("node:sqlite");
    const db=new DatabaseSync(path.join(home,"desktop","workspace-"+k+".sqlite"),{readOnly:true});
    const cases=db.prepare("SELECT body FROM cases").all().map(r=>JSON.parse(r.body));
    const board=JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
    assert.equal(cases.length,5);
    const bySource = name=>cases.find(c=>c.signal.origin===name);
    for(const [first,second] of [["Uptime Kuma","Jira"],["Grafana","GitLab"]]){
      const a=bySource(first),b=bySource(second);
      assert.ok(a.closed && !b.closed);
      assert.equal(b.signal.owner,a.id);
      assert.equal(b.sessions.standard,undefined);
      assert.equal(a.sessions.standard.turns.length,1);
      assert.ok(a.sessions.standard.turns[0].evidence.some(s=>s.includes(first)));
    }
    const observed=bySource("Uptime Kuma");
    assert.equal(observed.observation.since,0);
    assert.ok(observed.update.events.includes("Handback"));
    assert.equal(board.notices.filter(s=>s.startsWith("觀察有變 · ")).length,1);
    const release=bySource("Harbor");
    assert.equal(release.signal.owner,release.id);
    assert.equal(release.sessions.standard.turns.length,1);
    assert.equal(board.model.generation,3);
    assert.deepEqual(board.model.follows,{});
    const suggested=board.agent.messages.filter(m=>m.first_task);
    assert.equal(suggested.length,1);
    assert.ok(!suggested[0].topics.length && !suggested[0].evidence.length && !suggested[0].page && !suggested[0].sent);
    assert.doesNotMatch(JSON.stringify(suggested[0]),/LAB-101|KUMA-1|CI-3142|REL-4827/);
    console.log("PASS live priority withdrawn during outage, restored for review, waiting skipped, edited ticket offered for retry");
    console.log("PASS approval removes shortcut, outage clears unfinished review, resumed ticket focuses its editor and retains unread summary");
    console.log("PASS invalidated draft discarded, own comment retains edits and directs resume to confirmation, recorded reply removes shortcut");
    const lookups = board.agent.messages.filter(m=>m.case_status);
    assert.deepEqual(lookups.map(m=>m.topics),[["LAB-101"],["KUMA-1"]]);
    assert.ok(lookups.every(m=>!m.evidence.length && !/共用調查|KUMA-1|LAB-101|查證完成|已解除/.test(m.text)));
    console.log("PASS live ticket and alert status, separate shared investigation, focus, gap, follow-up and retry");
    const pages = board.agent.messages.filter(m=>m.title==="工作總覽");
    assert.equal(pages.length,1);
    assert.equal(pages[0].page_state.rows.find(r=>r.id==="LAB-101").kind,"draft");
    assert.equal(bySource("Jira").prompt.kind,"retry");
    console.log("PASS original overview reflects linked review, Jira outage, comment, deadline and retry without redispatch");
    console.log("PASS next task navigates to linked review, skips pending follow-up, pauses on outage and resumes at the updated ticket");
    const statuses = board.agent.messages.filter(m=>m.return_status);
    assert.deepEqual(statuses.map(m=>m.topics), [["LAB-101"], ["LAB-101"]]);
    assert.equal(statuses[1].question,"第 "+(pages[0].topics.indexOf("LAB-101")+1)+" 張可以轉回嗎？");
    assert.ok(statuses.every(m=>!m.sent && !m.evidence.length && !/可轉回|已回覆|確認影響|待覆核/.test(m.text)));
    console.log("PASS",statuses[1].question,"resolved to LAB-101 on the original overview");
    console.log("PASS linked return status follows active alert, review, approval, Jira outage, own comment, follow-up and retry");
    assert.deepEqual(board.agent.messages.filter(m=>m.title==="追蹤排程").map(m=>m.question),
      ["追蹤 LAB-101 每 10 分鐘 共 60 分鐘"]);
    const replyTasks=board.agent.messages.at(-1);
    assert.deepEqual(replyTasks.page,["reply_tasks",0]);
    assert.deepEqual(replyTasks.topics,["LAB-101"]);
    assert.equal(replyTasks.page_state.total,1);
    assert.equal(replyTasks.page_state.rows[0].kind,"retry");
    assert.ok(!replyTasks.evidence.length && !replyTasks.sent);
    console.log("PASS a recorded reply stays out of active work during a gap and returns for recheck after mixed edits");
    console.log("PASS LAB-101 reply recheck visible in task bar and priority with 0 list opens, 2 list opens to cross-check IDs, 1 direct click to focus");
    const daily=board.agent.messages.at(-2);
    assert.equal(daily.title,"每日總結");
    const activity=daily.daily_activity || [];
    const rounds=cases.flatMap(c=>c.sessions.standard?.turns || []).filter(t=>t.time>=daily.daily_start);
    assert.equal(activity.flatMap(entry=>entry.rounds).length,rounds.length);
    const recovered=cases.filter(c=>c.closed && c.alert && c.updated>=daily.daily_start);
    assert.deepEqual(activity.filter(entry=>entry.recovered_at).map(entry=>entry.id).sort(),recovered.map(c=>c.id).sort());
    console.log("PASS daily summary",rounds.length,"original investigations and",recovered.length,"recovered alerts");
    const answer=board.agent.messages.at(-3);
    assert.equal(answer.question,"LAB-101 和哪一個事件有關？目前還需要做什麼？");
    assert.deepEqual(answer.sent.cases,["LAB-101"]);
    assert.ok(!Object.hasOwn(board.model,"answer_comments"),"Transient comment links persisted");
    assert.deepEqual(daily.daily_answers || [], answer.time >= daily.daily_start ? [answer.number] : []);
    console.log("PASS daily cross-case questions",(daily.daily_answers || []).length,"without new investigation");
    assert.deepEqual(answer.topics,["LAB-101",bySource("Uptime Kuma").id]);
    assert.equal(answer.evidence.length,2);
    assert.ok(answer.evidence.some(s=>s.includes("Jira LAB-101")));
    assert.ok(answer.evidence.some(s=>s.includes("Uptime Kuma KUMA-1")));
    console.log("Follow-up:",answer.text);
    assert.equal(board.agent.messages.filter(m=>m.title==="跨來源關聯").length,2);
    assert.ok(!board.agent.messages.some(m=>["關聯工單待覆核","建議轉回"].includes(m.title)));
    for(const origin of ["Jira","GitLab"]){
      const ticket=bySource(origin);
      assert.equal(ticket.prompt.kind,origin==="Jira"?"retry":"review");
      assert.equal(ticket.review.at,0);
      assert.equal(ticket.review.draft,"");
    }
    const edited=bySource("Jira");
    assert.deepEqual(cases.filter(c=>c.source_check).map(c=>[c.id,c.source_check]),[["LAB-101","retry"]]);
    assert.equal(edited.source_version,revision);
    assert.ok(!edited.reply_base);
    assert.ok(edited.contact.at>0 && edited.contact.next===null && edited.changed);
    const at = Math.floor(Date.parse(revision) / 1000);
    assert.ok(at > edited.contact.at);
    assert.deepEqual(cases.filter(c => c.reply_comment).map(c => [c.id, c.reply_comment]), [
      ["LAB-101", {registered:edited.contact.at, from:oncallActivity.from, through:revision, at}],
    ]);
    const history = db.prepare("SELECT entry FROM audit UNION ALL SELECT body FROM history").all();
    const outbox = db.prepare("SELECT body FROM outbox").all();
    assert.ok(!/結帳重試|送出付款後畫面仍停在轉圈/.test(JSON.stringify([cases,board,history,outbox])),
      "Comment preview leaked into the workspace or history");
    console.log("PASS reading and returning to the same answer, 4 clicks via ticket, 2 directly, preserved focus, scroll, draft and work");
    console.log("PASS public comment from ticket, answer and status, 3 GETs across a Jira refresh, no text or transient links persisted");
    assert.ok(!/lab-user|lab-reporter|oncallActivity|comment_added|verifiedActor/.test(JSON.stringify([cases,board,history])),
      "Stored account ID or raw Jira activity");
    console.log("PASS one verified public comment after registration, same revision polled again, no duplicate prompt, account ID or raw event stored");
    console.log("PASS case status tracks registration, own comment, Jira gap and verified public comment on replay, no stale deadline or reply on shared alert");
    assert.equal(edited.contact.stopped_follow,true);
    assert.ok(edited.update.events.includes("Edited") && !edited.update.events.includes("FollowupDue"));
    assert.ok(edited.update.events.includes("Invalidated"));
    assert.equal(bySource("GitLab").update,undefined);
    assert.equal(bySource("Grafana").update,undefined);
    assert.equal(cases.filter(c=>c.update).length,3);
    console.log("PASS 5 unread, 3 incident groups, one group acknowledged, 3 other records still unread");
    // Infer the workload from the source events, independently of unread flags,
    // assistant text, and the work bar's eligibility calculation.
    const expected = ["Jira","GitLab","Harbor"].map(origin =>
      [bySource(origin).id, origin==="Jira" ? "retry" : "review"]).sort();
    const due = cases.filter(c=>c.prompt && !c.prompt.until && !c.observation.since)
      .map(c=>[c.id,c.prompt.kind]).sort();
    const unique = new Set(due.map(([id])=>id));
    const missed = expected.filter(([id])=>!unique.has(id)).length;
    assert.deepEqual(due,expected);
    assert.deepEqual(daily.page_state.rows.map(r=>[r.id,r.kind]).sort(),expected);
    assert.deepEqual(pages[0].topics.slice().sort(),expected.map(([id])=>id));
    console.log("PASS final workload",due,"missed",missed,"duplicate tasks",due.length-unique.size,
      "task bar, live overview, daily summary, 0 main-page switches");
    const owners = [...new Set(cases.map(c=>c.signal.owner))].sort();
    const jobs = cases.filter(c=>c.sessions.standard);
    assert.deepEqual(jobs.map(c=>c.id).sort(),owners);
    assert.deepEqual(jobs.map(c=>c.sessions.standard.generation).sort((a,b)=>a-b),
      Array.from({length:board.model.generation},(_,i)=>i+1));
    const questions = board.agent.messages.filter(m=>m.sent);
    assert.deepEqual(questions.map(m=>m.number),[answer.number]);
    assert.equal(answer.title,"平台 · 跨案關聯");
    console.log("PASS standard investigations",jobs.length,"repeat dispatches",board.model.generation-owners.length,
      "platform questions",questions.length,"model sub-agent calls not measured");
    const registrations = cases.filter(c=>c.contact?.at);
    assert.deepEqual(registrations.map(c=>c.id),[edited.id]);
    console.log("PASS simulated Jira comments",comments,"current reply registrations",registrations.length,
      "external operator actions not measured");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM outbox").get().n,0);
    assert.equal(wrong,0);
    db.close();
    console.log("PASS Jira outage, one recovery check, preserved unsent question, no repeat dispatch");
    console.log("PASS 5 records, 3 investigations, 2 links, 2 recoveries, 0 writes");
    return;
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
    // Suspending Kuma for a full desktop poll can expire the lab socket.
    if (!socket.connected) {
      beat = undefined;
      socket.connect();
      await wait("Kuma socket after timeout", () => socket.connected);
      await send("login", {username:"ade",password:kp});
    }
    await wait("fresh recovery heartbeat", () => beat?.status === 1);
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
    assert.equal(s.model,"");
    assert.equal(s.runtime,"平台 · 來源摘要");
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
