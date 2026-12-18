const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const dir = fs.mkdtempSync(
  path.join(require("node:os").tmpdir(), "oncall-smoke-"),
);
try {
  for (let run = 1; run <= 2; run++) {
    const text = execFileSync(
      path.resolve(
        __dirname,
        "../apps/desktop/src-tauri/target/debug/oncall-ade",
      ),
      [],
      {
        env: { ...process.env, ADE_TEST_HOME: dir },
        encoding: "utf8",
        timeout: 90000,
        killSignal: "SIGKILL",
      },
    );
    const mode = process.env.ADE_TEST_VISIBLE === "1" ? "visible" : "hidden";
    assert.ok(text.includes("ADE smoke passed (" + mode + ")"));
    const db = new DatabaseSync(path.join(dir, "demo.sqlite"), {
      readOnly: true,
    });
    const state = JSON.parse(
      db.prepare("SELECT body FROM cases WHERE id=?").get("DEMO-101").body,
    );
    db.close();
    for (const round of ["personal", "standard"])
      assert.equal(state.sessions[round].turns.length, 1);
    console.log("PASS desktop launch", run);
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
