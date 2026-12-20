// Hold one isolated desktop chat until the local command receipts are durable.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { setTimeout: delay } = require("node:timers/promises");

async function run(dir) {
  const file = path.join(dir, "investigations.sqlite");
  const now = Math.floor(Date.now() / 1000);
  const ids = ["BUSY-101", "BUSY-102"];
  const cases = Object.fromEntries(ids.map((id, i) => [id, {
    id, title: `工單 ${id}`, service: "GitLab", env: "stage", team: "平台",
    assignee: "demo", opened: now - 120 + i, updated: now - 120 + i,
  }]));
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config: {
        ai: true, logs: true, auto: false, scenario: "busy-commands", jira: "preview",
        skill: "oncall", onboarded: true, team: "平台", feedback: false,
      },
      cases, model: { restored: true },
    }));
  } finally {
    seed.close();
  }

  const question = "BUSY-101 目前進度如何？";
  const commands = ["值班有什麼", "重查 BUSY-102", "取消調查 BUSY-102", "查狀態 第 2 張"];
  const child = spawn(
    process.argv[2] || path.resolve(__dirname, "../apps/desktop/src-tauri/target/debug/oncall-ade"),
    [],
    {
      timeout: 50000,
      stdio: ["ignore", "pipe", "inherit"],
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("ADE_"))),
        HOME: dir, ADE_TEST_HOME: dir, ADE_PLATFORM_TEST: "1", ADE_PREVIEW_TEST: "1",
        ADE_TEST_HOLD_CHAT: "1",
      },
    },
  );
  const closed = once(child, "close");
  let output = "";
  child.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; });
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout=2000");
    const read = () => JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
    let held;
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
      await Promise.race([closed, delay(100)]);
      const b = read();
      if (output.includes("ADE rendered 4") && b.agent?.messages.at(-1)?.question === commands.at(-1)) {
        held = b;
        break;
      }
    }
    assert.ok(held, "The desktop did not render all four commands in order while the question was pending");
    assert.equal(held.model.cloud_chat, true);
    assert.equal(held.model.subscription, true);
    assert.equal(held.model.question, question);
    assert.deepEqual(held.model.sent, { time: held.model.since, after_message: 0, cases: ["BUSY-101"] });
    assert.equal(held.model.status, "OpenCode 調查中");
    assert.deepEqual(held.model.queued, []);
    assert.deepEqual(held.agent.messages.map(m => m.question), commands);
    for (const m of held.agent.messages) assert.equal(m.sent, undefined);
    assert.deepEqual([...held.agent.messages[0].topics].sort(), ids);
    for (const m of held.agent.messages.slice(1)) assert.deepEqual(m.topics, ["BUSY-102"]);
    assert.match(held.agent.messages.at(-2).text, /已取消/);
    assert.equal(held.agent.messages.at(-1).case_status, true);
    assert.doesNotMatch(held.agent.messages.at(-1).text, /已取消|BUSY-102/);
    fs.writeFileSync(path.join(dir, "release-chat"), "", { flag: "wx" });
    const [code, signal] = await closed;
    assert.equal(code, 0, "Desktop failed to finish after release: " + (signal || code));
    assert.match(output, /ADE smoke passed \(hidden\)/);
    const b = read();
    assert.deepEqual(b.agent.messages.slice(0, -1), held.agent.messages);
    assert.equal(b.agent.messages.at(-1).question, question);
    assert.deepEqual(b.agent.messages.at(-1).sent, held.model.sent);
    assert.ok(b.agent.messages.at(-1).time >= held.agent.messages.at(-1).time);
    assert.match(b.agent.messages.at(-1).text, /OpenCode 未取得本輪可核對的工具證據/);
    assert.equal(b.model.question, "");
    assert.equal(b.model.subscription, false);
    assert.deepEqual(b.model.queued, []);
    assert.equal(b.model.generation, 1);
    const rows = db.prepare("SELECT body FROM cases ORDER BY id").all().map(r => JSON.parse(r.body));
    assert.deepEqual(rows.map(c => c.id), ids);
    assert.deepEqual(rows[0].sessions, {});
    assert.equal(rows[1].sessions.standard.state, "cancelled");
    assert.deepEqual(rows[1].sessions.standard.turns, []);
    assert.doesNotMatch(JSON.stringify([b, rows]), /還有哪些影響需要確認|重查 BUSY-101 BUSY-102|下一筆指令草稿|手動修改未送出/);
    assert.equal(db.prepare("SELECT count(*) n FROM outbox").get().n, 0);
    assert.equal(fs.existsSync(path.join(dir, ".local/share/oncall-ade/runtime")), false);
    console.log("PASS busy desktop, 4 local commands in order, delayed reply links to original question and back, separate drafts, rejected free text and multiple targets, no extra dispatch or outbox");
  } finally {
    db.close();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  }
}

const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-busy-"));
run(dir).finally(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  .catch(e => { console.error(e); process.exitCode = 1; });
