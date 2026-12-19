// Same directory as an old fixture database: the clean launch must never open it.
const { execFileSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path");
const dir = fs.mkdtempSync(
  path.join(require("node:os").tmpdir(), "ade-clean-"),
);
try {
  const old = path.join(dir, "demo.sqlite");
  fs.writeFileSync(old, "old workspace");
  for (let run = 0; run < 2; run++) {
    const result = execFileSync(
      process.argv[2] ||
        path.resolve(
          __dirname,
          "../apps/desktop/src-tauri/target/debug/oncall-ade",
        ),
      [],
      {
        env: {
          ...process.env,
          ADE_TEST_HOME: dir,
          ADE_EMPTY_WORKSPACE: "1",
          ADE_SOURCE_LAB: undefined,
        },
        timeout: 25000,
        encoding: "utf8",
      },
    );
    assert.match(result, /ADE smoke passed/);
    const db = new DatabaseSync(path.join(dir, "workspace.sqlite"), {
      readOnly: true,
    });
    const board = JSON.parse(
      db.prepare("select data from workspace").get().data,
    );
    for (const table of ["cases", "history", "outbox"])
      assert.equal(db.prepare("select count(*) as n from " + table).get().n, 0);
    assert.equal(board.watch.samples.length, 0);
    assert.equal(board.agent.messages.length, 0);
    assert.equal(board.notices.length, 0);
    db.close();
    assert.equal(fs.readFileSync(old, "utf8"), "old workspace");
  }
  console.log(
    "PASS clean launch, restart, blocked fixtures and isolated storage",
  );
} finally {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
