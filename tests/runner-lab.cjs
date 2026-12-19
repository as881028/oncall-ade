const assert = require("node:assert/strict");
const {
  job,
  snapshot,
  runtime,
  sensitive,
} = require("../scripts/runner-lab/lab.cjs");
const checks = [
  ["down", "現在 GitLab 狀況如何", /42/],
  ["down", "為什麼離線", /DNS|解析/i],
  ["down", "查詢修復離線 Runner 的 SOP", /DNS|解析|心跳/],
  ["partial", "還有什麼問題未解決", /3|三/],
  ["blind", "目前排隊幾件", /503|無法|中斷/],
  ["up", "現在狀況如何", /0|零|無排隊|沒有排隊/],
];
(async () => {
  const model = process.argv.includes("--model") && runtime();
  const history = [];
  try {
    assert(sensitive.test("token=demo"));
    for (const [stage, q, pattern] of checks) {
      const input = job(snapshot(stage), q, history);
      const evidence = Object.values(input.sources).join(" ");
      assert.match(evidence, pattern);
      if (q.includes("SOP")) assert.match(evidence, /RB-17/);
      if (stage === "partial") {
        assert.doesNotMatch(evidence, /RB-17/);
        assert.match(evidence, /13 件/);
      }
      if (!q.includes("狀況") || stage === "up")
        assert.doesNotMatch(evidence, /42 件/);
      if (model) {
        const { answer, evidence: used } = await model.ask(input);
        console.log(stage, q, answer);
        assert.deepEqual(
          used,
          Object.entries(input.sources).map(([k, v]) => k + " · " + v),
        );
        assert.match(answer, pattern);
        if (!q.includes("狀況") || stage === "up")
          assert.doesNotMatch(answer, /42/);
        history.push({ question: q });
      }
    }
    console.log("PASS 6 runner scenarios");
  } finally {
    if (model) model.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
