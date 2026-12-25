// Reproduce the original desktop failures in fresh profiles. Control cases
// vary only the source, the user question or the provider's final answer.
const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const path = require("node:path");
const sample = require("../../apps/desktop/src/testVerbatimFinal.json");
assert(process.argv[2], "Usage: node tests/operational-acceptance/word-independent.cjs BINARY [group [termIndex]]");
const binary = path.resolve(process.argv[2]);
const terms = [
  "服務版本需要核對", "OAuth access token 自動更新失敗", "password reset failed", "password reset",
  "password expiry 檢查", "請從 Vault 取得 token", "detect secret stage", "component@-latest",
  "請核對 1700000000000", "查閱 https://example.invalid/docs", "請核對 123", "請核對部署代號",
  "Authorization header 設定需要檢查", "請從 Vault 取得文件", "component-latest", "查閱 example.invalid/docs",
];
const subset = [0, 4, 7, 8, 9];
const groups = {
  general: terms.map((_, i) => i), manual: subset, feedback: subset, "ticket-sop": subset,
  "fixed-manual": subset, "fixed-feedback": subset, verbatim: subset,
};

function scenario(group, i) {
  const term = terms[i];
  if (group === "verbatim" || group === "ticket-sop") {
    const entry = {route: "manual", index: 0, term, question: sample.questions.manual,
      gap: {route: "manual", kind: "verbatim"}};
    if (group === "ticket-sop") {
      entry.term = "工單延遲";
      entry.sopBody = "手冊說明。" + term + "。核對服務健康。";
      entry.sopProbe = term;
    }
    return entry;
  }
  if (group.startsWith("fixed-")) {
    return {route: group.slice(6), index: 0, audit: true, independent: false,
      term: group === "fixed-manual" ? "服務版本需要核對。" + term : term};
  }
  return {route: group, index: i === 0 ? 0 : 1, term, independent: true, audit: true};
}

for (const group of process.argv[3] ? [process.argv[3]] : Object.keys(groups)) {
  assert(Object.hasOwn(groups, group), "Unknown group");
  for (const termIndex of process.argv[4] === undefined ? groups[group] : [Number(process.argv[4])]) {
    assert(groups[group].includes(termIndex), "Unknown term index for group");
    const entry = scenario(group, termIndex);
    const child = spawnSync(process.execPath, [path.join(__dirname, "../native-opencode/fixture.cjs"), "--company", binary], {
      env: {...process.env, ADE_ENTRY_ACCEPTANCE: JSON.stringify(entry)},
      encoding: "utf8", timeout: 210000, maxBuffer: 16e6,
    });
    const output = (child.stdout || "") + (child.stderr || "");
    const match = output.match(/^ENTRY_RESULT=(.+)$/m);
    const row = match && JSON.parse(match[1]);
    const pass = child.status === 0 && output.includes("PASS profile unchanged, OpenCode and MCP workers stopped")
      && row?.status === "PASS" && row.route === entry.route && row.modelTurnsObserved === 1
      && row.exact && row.inert && (entry.gap ? row.stage === "verbatim" && row.noPromotion && row.localOnly
        : row.stage === "visible-answer" && (entry.route === "manual" ? row.verified : entry.route === "feedback" ? row.currentEvidenceOnly : row.receiptOnly))
      && (!entry.sopBody || (row.referenceObserved && row.sopAccepted && row.currentEvidenceOnly && row.restartRestored && row.sourceRestricted === false));
    console.log(JSON.stringify({group, termIndex, exit: child.status, ...row, status: pass ? "PASS" : "FAIL"}));
    if (!pass) {
      if (!match) console.error(child.error?.code || output.slice(-1800));
      process.exitCode = 1;
    }
  }
}
