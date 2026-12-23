const {test} = require("node:test");
const assert = require("node:assert/strict");
const {replyUpdates} = require("../apps/desktop/src/replyUpdates.ts");

const flush = () => new Promise(resolve => setImmediate(resolve));

function watch(t, send) {
  let tick;
  global.window = {
    setInterval(fn, ms) {
      assert.equal(ms, 400);
      assert.equal(tick, undefined);
      tick = fn;
      return 1;
    },
    clearInterval(id) {
      assert.equal(id, 1);
      tick = undefined;
    },
  };
  t.after(() => {
    delete global.window;
    assert.equal(tick, undefined);
  });
  return {subscribe:replyUpdates(send), async poll() { tick(); await flush(); }};
}

const query = ([id, generation, knownRevision]) => ({id, generation, knownRevision});
const answer = ({id, generation, knownRevision}, revision = 1) => ({
  generation, revision, state:"received",
  parts:knownRevision === revision ? null : ["  数据\r\n", id, " #" + revision + "　"],
});

for (const size of [1, 10, 40]) {
  test(size + " cases share one read per 400 ms, including an extra detail", async t => {
    let calls = 0, sent = 0;
    const view = new Map();
    const {subscribe, poll} = watch(t, async (cmd, p) => {
      calls++;
      const batch = cmd === "opencode_final_texts";
      assert.equal(batch, size > 1);
      const queries = batch ? p.queries.map(query) : [p];
      assert.equal(queries.length, size);
      const results = queries.map(q => {
        const v = answer(q);
        if (v.parts) sent++;
        return [q.id, v];
      });
      return batch ? results : results[0][1];
    });
    const off = Array.from({length:size}, (_, i) =>
      subscribe("OPS-" + i, 4, v => view.set(i, v.parts?.join(""))));
    off.push(subscribe("OPS-0", 4, v => view.set("detail", v.parts?.join(""))));
    await flush();
    assert.equal(calls, 1);
    for (let i = 0; i < 150; i++) await poll();
    assert.equal(calls, 151);
    assert.equal(sent, size);
    assert.equal(view.size, size + 1);
    for (let i = 0; i < size; i++) assert.equal(view.get(i), "  数据\r\nOPS-" + i + " #1　");
    assert.equal(view.get("detail"), view.get(0));
    off.forEach(f => f());
  });
}

test("partial revocation, mismatched keys and transport failures drop stale text immediately", async t => {
  let round = 0, a, b;
  const {subscribe, poll} = watch(t, async (_, {queries}) => {
    const [first, second] = queries.map(query);
    round++;
    if (round === 6) throw Error("offline");
    const row = ["A", answer(first)];
    if (round === 2) row[1] = {state:"unavailable", generation:null, parts:null};
    if (round === 3) row[1].generation++;
    if (round === 4) row[0] = "B";
    return [row, ["B", answer(second, round > 1 ? 2 : 1)]];
  });
  const stopA = subscribe("A", 1, v => {a = v;});
  const stopB = subscribe("B", 1, v => {b = v;});
  await flush();
  assert.equal(a.parts[1], "A");
  for (let i=0; i<3; i++) {
    await poll();
    assert.equal(a.parts, null);
    assert.equal(b.parts.join(""), "  数据\r\nB #2　");
  }
  await poll();
  assert.equal(a.parts[1], "A");
  await poll();
  assert.equal(a.parts, null);
  assert.equal(b.parts, null);
  await poll();
  assert.equal(a.parts[1], "A");
  assert.equal(b.parts[1], "B");
  stopA();
  stopB();
});

test("a slow response cannot populate a newly mounted detail or a later generation", async t => {
  const pending = [], seen = [];
  const {subscribe, poll} = watch(t, (_, query) =>
    new Promise(resolve => pending.push(() => resolve(answer(query)))));
  const stop = subscribe("A", 1, v => seen.push(v.generation));
  await flush();
  await poll();
  assert.equal(pending.length, 1);
  const close = subscribe("A", 1, v => seen.push(v.generation));
  await flush();
  pending.shift()();
  await flush();
  assert.deepEqual(seen, []);
  stop();
  close();
  const end = subscribe("A", 2, v => seen.push(v.generation));
  await flush();
  pending.pop()();
  await flush();
  pending.shift()();
  await flush();
  assert.deepEqual(seen, [2]);
  end();
});
