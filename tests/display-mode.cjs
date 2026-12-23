// A pre-upgrade workspace has no display preference. Use a real WebView and
// reopen the same SQLite database to exercise opt-in and restore defaults.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");

const home = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "ade-display-"));
try {
  const file = path.join(home, "investigations.sqlite");
  const t = Math.floor(Date.now() / 1000);
  const id = "OPS-101", updated = t - 100;
  const ticket = {
    id, title:"結帳服務延遲", service:"checkout", env:"stage", team:"平台",
    assignee:"demo", severity:2, opened:t - 180, updated, source_version:"first",
    sessions:{standard:{state:"done", turns:[{time:t - 60, question:"首次唯讀查證",
      answer:"服務已恢復，請確認影響範圍。", evidence:["監控 · 服務已恢復"]}]}},
    review:{revision:1}, prompt:{kind:"review", until:0, revision:1, severity:2, updated},
  };
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE workspace(id INTEGER PRIMARY KEY,data TEXT NOT NULL)");
    const notices = ["追蹤到期 · 仍有查證進行中","追蹤到期 · 請核對查證缺口",
      "追蹤到期 · 最後一次比對未變","追蹤到期 · 已有重查結果",
      "追蹤間隔無效，已停止追蹤","排程失敗，已停止追蹤"].map((s,i) => (i%2 ? "OPS-102" : id)+" "+s);
    seed.prepare("INSERT INTO workspace VALUES(1,?)").run(JSON.stringify({
      config:{ai:true, logs:true, auto:false, scenario:"display-mode", jira:"preview",
        skill:"oncall", onboarded:true, team:"平台", feedback:false},
      notices, notice_times:notices.map((_,i)=>t-120*i),
      cases:{[id]:ticket, "OPS-102":{...ticket, id:"OPS-102", opened:t-360, updated:t-240,
        team:"交付", service:"delivery", title:"發送通知延遲", sessions:{}, prompt:undefined, review:undefined}}, model:{restored:true}, agent:{recent:[id]},
    }));
  } finally {seed.close();}
  for (const expected of [true,false]) {
    const output = execFileSync(process.argv[2] ||
      path.resolve(__dirname,"../apps/desktop/src-tauri/target/debug/oncall-ade"),[],{
      encoding:"utf8", timeout:50000,
      env:{...Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith("ADE_"))),
        HOME:home, ADE_TEST_HOME:home, ADE_PLATFORM_TEST:"1", ADE_PREVIEW_TEST:"1"},
    });
    assert.match(output,/ADE smoke passed \(hidden\)/);
    const db = new DatabaseSync(file,{readOnly:true});
    try {
      const b = JSON.parse(db.prepare("SELECT data FROM workspace").get().data);
      assert.equal(b.config.advanced_ui,expected);
      assert.equal(b.config.auto,false);
      assert.deepEqual(JSON.parse(db.prepare("SELECT body FROM cases WHERE id=?").get(id).body)
        .sessions.standard.turns,ticket.sessions.standard.turns);
      const stored = [JSON.stringify(b), ...db.prepare("SELECT body FROM cases").all().map(row => row.body)];
      assert.doesNotMatch(stored.join(" "),/一般問題|同一張單的聊天問題|詳情要查的問題|確認通知何時送達/);
      console.log("PASS display preference",expected?"upgrade / enable":"restart / disable","with isolated in-memory drafts, original results and no persisted input");
    } finally {db.close();}
  }
} finally {fs.rmSync(home,{recursive:true,force:true});}
