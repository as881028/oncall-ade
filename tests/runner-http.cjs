const test = require("node:test");
const assert = require("node:assert/strict");
const createLab = require("../scripts/runner-lab/server.cjs");
test("isolated runner simulation", async (t) => {
  let resolve, seen;
  const server = createLab(() => ({
    ask(input) {
      seen = input;
      return new Promise((r) => (resolve = r));
    },
    close() {},
  }));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  const post = (route, body, origin = url) =>
    fetch(url + route, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  assert.equal((await fetch(url + "/state").then((r) => r.json())).queue, 42);
  assert.equal(
    (await post("/stage", { stage: "up" }, "https://example.org")).status,
    403,
  );
  assert.equal((await post("/stage", { stage: "unknown" })).status, 400);
  assert.equal((await post("/ask", { question: "token=sample" })).status, 400);
  assert.equal(
    (await post("/stage", { stage: "partial" }).then((r) => r.json())).queue,
    13,
  );
  const first = post("/ask", { question: "現在狀況如何" });
  for (let i = 0; i < 100 && !resolve; i++)
    await new Promise((r) => setTimeout(r, 5));
  assert.match(seen.sources.GitLab, /13 件/);
  assert.equal((await post("/stage", { stage: "up" })).status, 409);
  resolve({ answer: "13 件", evidence: [seen.sources.GitLab] });
  assert.equal((await (await first).json()).state.queue, 13);
  const blind = await post("/stage", { stage: "blind" }).then((r) => r.json());
  assert.equal(blind.queue, undefined);
  assert.equal(
    (await post("/stage", { stage: "up" }).then((r) => r.json())).queue,
    0,
  );
});
