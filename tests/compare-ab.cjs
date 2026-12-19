// Offline pairing only. It never starts either provider.
const fs = require("node:fs");
const assert = require("node:assert/strict");
function load(file, model) {
  const rows = fs.readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
  assert.equal(rows.length, 12, "incomplete arm");
  const map = new Map(rows.map(r => [r.id, r]));
  assert.equal(map.size, rows.length, "duplicate question");
  for (const row of rows) {
    assert.match(row.sha, /^[0-9a-f]{64}$/);
    assert.ok(Number.isFinite(row.ms) && row.ms >= 0);
    if (row.error) continue;
    assert.equal(row.model, model);
    assert.equal(row.usage.calls, 1);
    assert.ok(row.answer?.trim());
  }
  return map;
}
const a = load(process.argv[2], "qwen2.5:7b");
const b = load(process.argv[3], "gpt-6.1-sol");
for (const [id, row] of a) assert.equal(row.sha, b.get(id)?.sha, id + " input differs");
for (const [name, map] of [["Qwen", a], ["ChatGPT", b]]) {
  const all = [...map.values()];
  const valid = all.filter(r => !r.error);
  const times = all.map(r => r.ms).sort((x, y) => x-y);
  console.log(name, { valid: valid.length, medianMs: (times[5]+times[6])/2,
    input: valid.reduce((n,r)=>n+r.usage.input,0), output: valid.reduce((n,r)=>n+r.usage.output,0) });
}
for (const [id, left] of a) {
  const right = b.get(id);
  console.log(id, "\nQwen", left.answer || left.error, "\nChatGPT", right.answer || right.error);
}
