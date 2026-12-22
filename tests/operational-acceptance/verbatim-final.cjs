// Synthetic model output is supplied only to the provider. No question, source
// or persisted scenario contains the sentinel that the desktop must display.
const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const path = require("node:path");
const sample = require("../../apps/desktop/src/testVerbatimFinal.json");
assert(process.argv[2], "Usage: node tests/operational-acceptance/verbatim-final.cjs BINARY [route]");
const binary = path.resolve(process.argv[2]);
const routes = process.argv[3] ? [process.argv[3]] : Object.keys(sample.questions);
for (const route of routes) {
  assert(Object.hasOwn(sample.questions, route), "Unknown route");
  const entry = {
    route, index: 0, term: "服務延遲", question: sample.questions[route],
    gap: {route, kind: "verbatim"},
  };
  const r = spawnSync(process.execPath, ["tests/native-opencode/fixture.cjs", "--company", binary], {
    env: {...process.env, ADE_ENTRY_ACCEPTANCE: JSON.stringify(entry)},
    encoding: "utf8", timeout: 210000, maxBuffer: 16e6,
  });
  const output = (r.stdout || "") + (r.stderr || "");
  const match = output.match(/^ENTRY_RESULT=(.+)$/m);
  const row = match && JSON.parse(match[1]);
  const pass = r.status === 0 && output.includes("PASS profile unchanged, OpenCode and MCP workers stopped")
    && row?.status === "PASS" && row.stage === "verbatim" && row.noPersistence
    && row.route === route && row.modelTurnsObserved === 1;
  console.log(JSON.stringify({route, exit: r.status, ...row, status: pass ? "PASS" : "FAIL"}));
  if (!pass) {
    if (!match) console.error(r.error?.code || output.slice(-1800));
    process.exitCode = 1;
  }
}
