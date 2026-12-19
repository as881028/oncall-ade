const http = require("node:http");
const fs = require("node:fs");
const { stages, snapshot, job, runtime, sensitive } = require("./lab.cjs");
function createLab(start = runtime) {
  let model,
    busy = false,
    stage = "down",
    history = [];
  const server = http.createServer(async (req, res) => {
    const send = (code, data) => {
      res.writeHead(code, {
        "Content-Type": "application/json; charset=utf-8",
      });
      res.end(JSON.stringify(data));
    };
    res.setHeader("Cache-Control", "no-store");
    const host = "127.0.0.1:" + server.address().port;
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== "http://" + host)
    )
      return send(403, {});
    if (req.method === "GET") {
      if (req.url === "/state") return send(200, snapshot(stage));
      if (req.url !== "/") return send(404, {});
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "X-Frame-Options": "DENY",
      });
      return res.end(fs.readFileSync(__dirname + "/index.html"));
    }
    if (
      req.method !== "POST" ||
      req.headers["content-type"] !== "application/json"
    )
      return send(400, {});
    let body = "";
    req.setEncoding("utf8");
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 2048) return send(413, {});
    }
    if (busy) return send(409, { error: "正在調查，請稍候" });
    let data;
    try {
      data = JSON.parse(body);
    } catch {
      return send(400, {});
    }
    if (
      req.url === "/stage" &&
      typeof data?.stage === "string" &&
      Object.hasOwn(stages, data.stage)
    ) {
      stage = data.stage;
      return send(200, snapshot(stage));
    }
    const q = data?.question;
    if (
      req.url !== "/ask" ||
      typeof q !== "string" ||
      !q.trim() ||
      q.length > 400 ||
      sensitive.test(q.normalize("NFKC"))
    )
      return send(400, { error: "限 400 字內的合成問題，請勿輸入敏感資料" });
    busy = true;
    try {
      const state = snapshot(stage);
      model ||= start();
      const result = await model.ask(job(state, q, history));
      history = [...history, { question: q }].slice(-2);
      send(200, { state, answer: result.answer, evidence: result.evidence });
    } catch {
      model?.close();
      model = null;
      send(503, { error: "本機推理失敗，請檢查 OpenCode 和 Ollama 後重試" });
    } finally {
      busy = false;
    }
  });
  server.on("close", () => model?.close());
  return server;
}
module.exports = createLab;
if (require.main === module) {
  const lab = createLab();
  lab.listen(0, "127.0.0.1", () =>
    console.log("http://127.0.0.1:" + lab.address().port),
  );
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => lab.close());
}
