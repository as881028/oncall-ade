const assert = require("node:assert/strict");
const {test} = require("node:test");
const {companyAssignments} = require("../apps/desktop/src/companyAssignments.ts");
const {overviewPage} = require("../apps/desktop/src/workOverview.ts");
const {sourceGap} = require("../apps/desktop/src/workPriority.ts");

function board(state, count = 0, at = 0) {
  return {model:{company:true, enabled:true}, cases:{}, assignments:{state, at, count}};
}

function page(b, now = 110, query = "open", total = 0, gap = false) {
  return overviewPage(b, {page:[query, 0], topics:[], page_state:{rows:[], total, gap}}, now);
}

test("only a fresh complete company snapshot confirms an empty list", () => {
  for (const state of ["unconfigured","loading","partial","unavailable","denied"]) {
    const p = page(board(state));
    assert.equal(p.assignments.state,state);
    assert.equal(p.assignments.count,undefined);
    assert.equal(p.showOriginalCount,false);
    assert.equal(p.totalLabel,"");
    assert.equal(p.summary,"");
    assert.doesNotMatch(p.assignments.title,/已確認|0 件/);
  }
  const noSnapshot = board();
  delete noSnapshot.assignments;
  assert.equal(page(noSnapshot).assignments.state,"unconfigured");
  const ready = page(board("ready",0,100));
  assert.equal(ready.assignments.title,"已確認目前沒有公司未結工單");
  assert.equal(ready.totalLabel,"目前共 0 件");
});

test("stale, partial and unreachable sources retain only last-success information", () => {
  const b = board("ready", 2, 100);
  assert.equal(companyAssignments(b,190).title,"公司未結工單 2 件");
  for (const state of ["stale","partial","unavailable"]) {
    b.assignments.state = state === "stale" ? "ready" : state;
    const a = companyAssignments(b,191);
    assert.equal(a.state,state);
    assert.equal(a.ready,false);
    assert.equal(a.count,2);
    assert.equal(a.at,100);
  }
  for (const [count, at] of [[0,0],[-1,100],[0,201]]) {
    assert.equal(companyAssignments(board("ready", count, at),200).ready,false);
  }
  for (const state of ["unconfigured", "denied"]) {
    const a = companyAssignments(board(state, 2, 100),110);
    assert.equal(a.at,0);
    assert.equal(a.count,undefined);
  }
});

test("the company status and source gate expire together, then reopen on a successful poll", () => {
  const b = board("ready", 2, 100);
  assert.equal(sourceGap(b,190),false);
  assert.equal(sourceGap(b,191),true);
  assert.equal(page(b,191).assignments.state,"stale");
  b.assignments.at = 192;
  assert.equal(sourceGap(b,192),false);
  b.jira_error = "公司工單清單不完整";
  assert.equal(sourceGap(b,192),true);
  b.jira_error = "";
  b.model.company = false;
  assert.equal(sourceGap(b,300),false);
  b.model.company = true;
  b.assignments.state = "unconfigured";
  b.kuma = {interval:10};
  b.sample = 300;
  assert.equal(sourceGap(b,325),false);
  assert.equal(sourceGap(b,326),true);
});

test("older pages keep their numbering, and incomplete totals do not hide Kuma alerts", () => {
  const b = board("partial", 1, 100);
  b.cases = {
    "OPS-1": {id:"OPS-1", assignee:"demo", observation:{}},
    "KUMA-1": {id:"KUMA-1", alert:true, observation:{}},
  };
  assert.equal(page(b).totalLabel,"已載入 2 件");
  assert.equal(page(b,110,"tickets").totalLabel,"已載入 1 件");
  assert.equal(page(b,110,"alerts").totalLabel,"目前共 1 件");
  assert.equal(page(b,110,"alerts").assignments,undefined);
  b.assignments.state = "ready";
  const current = page(b,110,"open",0,true);
  assert.equal(current.total,2);
  assert.equal(current.assignments.count,1);
  assert.equal(current.showOriginalCount,false);
  assert.equal(current.relist,true);
  assert.deepEqual(current.rows,[]);
  b.model.company = false;
  assert.equal(page(b).assignments,undefined);
  assert.equal(page(b).totalLabel,"目前共 2 件");
});
