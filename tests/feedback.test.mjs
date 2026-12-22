import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { service } from "../services/feedback/server.mjs";
import { evaluate, metrics } from "../services/feedback/evaluation.mjs";
const evt = (kind, time, data) => ({
  id: "DEMO-1",
  key: kind + time,
  kind,
  time,
  data,
});
const answer = (t) =>
  evt("analysis", t, {
    first: true,
    round: "standard",
    turn: { answer: "核對延遲。", ip: "192.0.2.7" },
  });
const reply = (t, props) =>
  evt("reply", t, { public: true, substantive: true, ...props });

test("loopback access, duplicate delivery, credentials, closed visibility and score replay", async (t) => {
  const s = service(
    ":memory:",
    new Map([
      ["demo-a", "A"],
      ["demo-b", "B"],
    ]),
  );
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  t.after(() => s.close());
  const call = (user, body) =>
    fetch("http://127.0.0.1:" + s.address().port + "/v1/records", {
      headers: { authorization: user },
      method: body ? "POST" : "GET",
      body: JSON.stringify(body),
    });
  assert.equal((await call("bad")).status, 401);
  const send = async (e, status = 200) =>
    assert.equal((await call("demo-a", e)).status, status);
  const read = async (user = "demo-a") => (await call(user)).json();
  await send(answer(30));
  await send(answer(30));
  await send({ ...answer(30), time: 55 }, 409);
  await send(reply(2, { text: "Bearer FAKE" }), 422);
  await send(reply(2, { text: "ordinary reply" }), 422);
  assert.equal((await read("demo-b")).events.length, 0);
  assert.equal((await read()).events.length, 1);
  await send(reply(20, { samePlan: true }));
  assert.ok((await read()).scores[0].early);
  await send(answer(10));
  assert.equal((await read()).scores[0].adoption, "Adopt");
  await send(reply(40, { partial: true, difference: "改步驟" }));
  await send(reply(41, { substantive: false }));
  await send(evt("closed", 50, true));
  const shared = await read("demo-b");
  assert.equal(shared.scores[0].adoption, "Modify");
  assert.equal(shared.metrics.count, 1);
  assert.ok(shared.revisions.some((r) => r.adoption === "Adopt"));
  assert.equal(shared.revisions.at(-1).adoption, "Modify");
  assert.equal(shared.events[0].data.turn.ip, "192.0.2.7");
  assert.equal(shared.metrics.correctness, null);
});
test("substantive replies, manual correction, early answer exclusion and independent outcomes", () => {
  const a = answer(2);
  assert.equal(
    evaluate([a, reply(3, { text: "核對 延遲！" })]).adoption,
    "Adopt",
  );
  assert.equal(evaluate([a, reply(3, { different: true })]).adoption, "Reject");
  assert.equal(evaluate([a, reply(3, { partial: true })]).adoption, "Modify");
  assert.equal(
    evaluate([a, reply(3, { public: false, different: true })]).adoption,
    null,
  );
  const x = evaluate([
    a,
    reply(3, { different: true }),
    evt("correction", 4, { rating: "Adopt" }),
    evt("proof", 5, { reference: "trace", result: "missingStep" }),
  ]);
  const y = evaluate([
    a,
    reply(1, { samePlan: true }),
    evt("proof", 5, {
      reference: "trace",
      result: "effective",
      reasonMismatch: true,
    }),
  ]);
  assert.deepEqual(metrics([x, y, evaluate([a])]), {
    count: 3,
    adoption: 1,
    correctness: 0.5,
    pending: 1,
    unrated: 2,
  });
  assert.equal(metrics([]).adoption, null);
  assert.ok(y.reasonMismatch);
});

import { readFileSync } from "node:fs";
import { permitted } from "../services/feedback/privacy.mjs";
test("same privacy fixtures apply at the HTTP boundary", () => {
  const rows = JSON.parse(
    readFileSync(new URL("./privacy-cases.json", import.meta.url), "utf8"),
  );
  for (const [input, ok] of rows)
    assert.equal(permitted({ items: [{ message: input }] }), ok);
  assert.equal(permitted({ x: { password: "demo" } }), true);
  assert.equal(permitted({ x: "\u0000" }), false);
  assert.equal(permitted({ x: "a".repeat(4097) }), false);
});
test("cursor includes newly visible old records without duplicates", async (t) => {
  const server = service(
    ":memory:",
    new Map([
      ["demo-a", "A"],
      ["demo-b", "B"],
    ]),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port + "/v1/records";
  async function submit(event, authorization = "demo-a") {
    const res = await fetch(url, {
      method: "POST",
      headers: { authorization },
      body: JSON.stringify(event),
    });
    assert.equal(res.status, 200);
  }
  const page = async (after) =>
    (
      await fetch(url + "?after=" + after, {
        headers: { authorization: "demo-b" },
      })
    ).json();
  for (let i = 1; i <= 55; i++) await submit(answer(i));
  await submit({ ...answer(60), id: "DEMO-2" }, "demo-b");
  const first = await page(0);
  assert.equal(first.events.length, 1);
  await submit(evt("closed", 71, true));
  const next = await page(first.cursor);
  assert.equal(next.events.length, 50);
  const last = await page(next.cursor);
  assert.equal(last.events.length, 6);
  assert.equal(
    new Set([...next.events, ...last.events].map((e) => e.key)).size,
    56,
  );
  assert.equal((await page(last.cursor)).events.length, 0);
});
