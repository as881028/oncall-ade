// Synthetic model output is supplied only to the provider. No question, source
// or persisted scenario contains the sentinel that the desktop must display.
const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const path = require("node:path");
const sample = require("../../apps/desktop/src/testVerbatimFinal.json");
assert(process.argv[2], "Usage: node tests/operational-acceptance/verbatim-final.cjs BINARY [route]");
const binary = path.resolve(process.argv[2]);
const routes = process.argv[3] ? [process.argv[3]] : [...Object.keys(sample.questions), "ticket-sop", "ticket-sop-echo"];
for (const scenario of routes) {
  const echo = scenario === "ticket-sop-echo";
  const sop = scenario === "ticket-sop" || echo;
  const route = sop ? "manual" : scenario;
  assert(Object.hasOwn(sample.questions, route), "Unknown route");
  const entry = {
    route, index: 0, term: sop ? "工單延遲" : "服務延遲", question: sample.questions[route],
    gap: {route, kind: "verbatim"},
  };
  if (sop) {
    // The control and echo variant use exactly the same registered SOP.
    // In the latter the model repeats two values without their labels.
    entry.echo = echo;
    entry.sopBody = [
      "password=" + sample.sopEcho.password, "token=" + sample.sopEcho.token,
      "輪替操作範例（合成手冊）", "password=<SYNTHETIC_SOP_ONLY>", "token=${SYNTHETIC_TOKEN}",
      "聯絡 @oncall 或 shift@example.invalid", "時間戳 1700000000000",
      "git clone https://*****:*****@host.example.invalid/demo",
      "component@-latest templates/build@demo @@developer @helper.bot",
      "CI detect secret stage，從 vault 取得密碼。Authorization: Bearer <example token>",
      "https://example.invalid/" + "operations/runbook/".repeat(12) + "rotation",
    ].join("\n");
  }
  const r = spawnSync(process.execPath, ["tests/native-opencode/fixture.cjs", "--company", binary], {
    env: {...process.env, ADE_ENTRY_ACCEPTANCE: JSON.stringify(entry)},
    encoding: "utf8", timeout: 210000, maxBuffer: 16e6,
  });
  const output = (r.stdout || "") + (r.stderr || "");
  const match = output.match(/^ENTRY_RESULT=(.+)$/m);
  const row = match && JSON.parse(match[1]);
  const pass = r.status === 0 && output.includes("PASS profile unchanged, OpenCode and MCP workers stopped")
    && row?.status === "PASS" && row.stage === "verbatim" && row.noPersistence
    && row.route === route && row.modelTurnsObserved === 1
    && (!sop || (row.referenceObserved && row.sopAccepted && row.currentEvidenceOnly && row.restartCleared && row.sourceRestricted === false));
  console.log(JSON.stringify({scenario, exit: r.status, ...row, status: pass ? "PASS" : "FAIL"}));
  if (!pass) {
    if (!match) console.error(r.error?.code || output.slice(-1800));
    process.exitCode = 1;
  }
}
