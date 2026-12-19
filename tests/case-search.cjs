const { test } = require("node:test");
const assert = require("node:assert/strict");
const { findCases } = require("../apps/desktop/src/caseSearch.ts");

function item(id, fields = {}) {
  return {
    id, title: "建置失敗", service: "Build API", assignee: "demo", severity: 0,
    opened: 10, updated: 20, alert: false, unlisted: false, closed: false, ...fields,
  };
}
function board(...rows) {
  return { cases: Object.fromEntries(rows.map(row => [row.id, row])) };
}
const ids = (b, text = "") => findCases(b, text).map(c => c.id);

test("search combines literal terms across ID, title and service, including full-width forms", () => {
  const b = board(
    item("CI-10", {title: "建置失敗 [x]", service: "Ｂｕｉｌｄ ＡＰＩ"}),
    item("CI-12", {title: "建置失敗 [x]", service: "Other"}),
    item("OPS-10", {title: "建置失敗 [x]"}),
    item("CI-15", {title: "建置中"}),
  );
  assert.deepEqual(ids(b, " 失敗　Ｃｉ－１\t api   [x] "), ["CI-10"]);
  assert.deepEqual(ids(b, "CI- 失敗"), ["CI-10", "CI-12"]);
  assert.deepEqual(ids(b, ".*"), []);
  assert.deepEqual(ids(b, "10建置"), []);
});

test("exact IDs beat longer IDs and title mentions even for a closed ticket", () => {
  const b = board(
    item("PAY-10", {severity:3}), item("PAY-1", {closed:true}),
    item("KUMA-3", {alert:true, title:"PAY-1 探測異常"}),
  );
  assert.deepEqual(ids(b, "ｐａｙ－１"), ["PAY-1", "PAY-10", "KUMA-3"]);
  assert.deepEqual(ids(b, "build pay-1"), ["PAY-1", "PAY-10", "KUMA-3"]);
});

test("visibility is checked before matching and only searchable fields are used", () => {
  const b = board(
    item("CI-1", {assignee:"other", title:"私有"}),
    item("CI-2", {assignee:"other", closed:true}),
    item("KUMA-1", {alert:true, assignee:""}),
    item("CI-3", {description:"私有", review:{draft:"私有"}, team:"私有", env:"私有"}),
  );
  assert.deepEqual(ids(b, "CI-1"), []);
  assert.deepEqual(ids(b, "私有"), []);
  assert.deepEqual(ids(b, "　\t  "), ["CI-3", "KUMA-1"]);
  b.cases["CI-3"].assignee = "other";
  assert.deepEqual(ids(b), ["KUMA-1"]);
});

test("active rows stay in priority order across heartbeat polls, followed by unlisted and closed", () => {
  const rows = [
    item("CI-3", {unlisted:true, updated:40}), item("CI-4", {unlisted:true, updated:60}),
    item("CI-1"), item("CI-2", {opened:5}),
    item("KUMA-3", {alert:true, severity:3, opened:12}),
    item("KUMA-2", {alert:true, severity:3, opened:12}),
    item("KUMA-1", {alert:true, severity:3, closed:true}),
    item("CI-5", {closed:true, updated:80}),
  ];
  const expected = ["KUMA-2", "KUMA-3", "CI-2", "CI-1", "CI-4", "CI-3", "CI-5", "KUMA-1"];
  const b = board(...rows);
  assert.deepEqual(ids(b), expected);
  b.cases["KUMA-3"].updated = 1000;
  assert.deepEqual(ids(board(...rows.reverse())), expected);
});

test("all matching rows remain available without mutating the board or copying drafts", () => {
  const rows = Array.from({length:73}, (_, n) => Object.freeze(item("LAB-" + (101 + n))));
  const b = board(...rows);
  Object.freeze(b.cases);
  Object.freeze(b);
  const matches = findCases(b, "建置");
  assert.equal(matches.length, rows.length);
  rows.forEach((row, i) => assert.equal(matches[i], row));
  assert.deepEqual(ids(b, "LAB-173"), ["LAB-173"]);
  assert.deepEqual(ids(board()), []);
});
