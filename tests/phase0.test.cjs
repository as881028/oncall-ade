const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {project} = require('../probes/phase0/fields.cjs');

const source = fs.readFileSync(path.join(__dirname, '../prototype/adapters.js'), 'utf8');
const {JiraAdapter, GrafanaAdapter, OpenCodeAdapter} = vm.runInNewContext(
  source + '\n({JiraAdapter, GrafanaAdapter, OpenCodeAdapter})', {});
const record = {
  id:'DEMO-101', service:'api', log:'192.0.2.7 timeout', summary:'逾時待查',
  description:'查詢逾時', owner:'測試值班者', token:'FAKE-ONLY',
  unrelatedEmail:'outside@example.invalid', extra:{password:'FAKE-ONLY'}
};

test('合成 Jira、SOP、歷史單、監控與同案追問，不載入後端或回饋服務', () => {
  const [ticket, other] = new JiraAdapter().list();
  const sample = new GrafanaAdapter().list().find(s => s.id === ticket.service);
  const sop = {api:'SOP-DEMO 查詢延遲分布'};
  const history = [{id:'OLD-1', service:'api', resolved:true}];
  const evidence = project('model', {...ticket, sop:sop[ticket.service],
    history:history.find(h => h.resolved && h.service === ticket.service).id,
    sampledAt:sample.sample, log:sample.failed ? 'API failure' : 'OK'});
  assert.ok(Date.parse(evidence.sampledAt));
  const ai = new OpenCodeAdapter();
  const session = ai.ask(ticket, JSON.stringify(evidence));
  assert.match(session.messages[0].question, /SOP-DEMO.*OLD-1.*API failure/);
  assert.equal(ai.ask(ticket, '還缺哪些證據？'), session);
  assert.equal(session.messages.length, 2);
  assert.notEqual(ai.session(other.id), session);
  ai.available = false;
  assert.throws(() => ai.ask(ticket, '重試'), /不可用/);
  assert.equal(session.messages.length, 2);
});

test('各用途只選指定欄位，歷史原文保留測試 IP，交接排除日誌', () => {
  for (const dest of ['model','handoff','feedback']) {
    const out = project(dest, record);
    assert.doesNotMatch(JSON.stringify(out), /FAKE-ONLY|outside@/);
    assert.equal(out.id, record.id);
    assert.equal(out.owner, dest === 'handoff' ? record.owner : undefined);
    assert.equal(out.log, dest === 'handoff' ? undefined : record.log);
  }
  assert.throws(() => project('handoff', {summary: record.log}), /review/);
  assert.throws(() => project('unknown', record), /unknown/);
});

test('三個用途拒絕夾帶模擬憑證的文字，錯誤訊息不回顯原文', () => {
  for (const [dest, key] of [['model','question'], ['handoff','summary'],
    ['feedback','log'], ['feedback','error'], ['feedback','toolResult']]) {
    for (const secret of ['Bearer FAKE', 'password=FAKE', 'access_token=FAKE',
      '-----BEGIN PRIVATE KEY-----\nFAKE', 'https://user:FAKE@example.invalid']) {
      assert.throws(() => project(dest, {...record, [key]:'line one\n'+secret}),
        e => e.message === 'credential review required');
    }
    assert.throws(() => project(dest, {[key]:{nested:['FAKE']}}), /field type/);
  }
});
