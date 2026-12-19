const assert = require("node:assert/strict");
const { test } = require("node:test");
const { reminderMinutes, reminderTime, sameReminder } = require("../apps/desktop/src/reminderTime.ts");

test("custom delay accepts whole minutes from one minute to one day", () => {
  for (const [raw, expected] of [["1", 1], [" ３０ ", 30], ["0015", 15], ["1440", 1440]]) {
    assert.equal(reminderMinutes(raw), expected);
  }
  for (const raw of ["", "0", "-1", "1.5", "1e2", "0x10", "1441", "12345", "1 2", "2分鐘"]) {
    assert.equal(reminderMinutes(raw), undefined, raw);
  }
});

test("compact deadline includes the date when the reminder crosses midnight", () => {
  const today = new Date();
  today.setHours(23, 55, 0, 0);
  const late = today.valueOf() / 1000;
  assert.equal(reminderTime(late, true), "23:55");
  const next = late + 15 * 60;
  assert.equal(reminderTime(next, true), reminderTime(next));
  assert.match(reminderTime(next, true), /\d+\/\d+.*00:10/);
});

const prompt = {kind: "retry", severity: 1, revision: 2, updated: 11, until: 200};
const item = {assignee: "demo", observation: {since: 0}, prompt};
test("expired, rescheduled or superseded reminders cannot be overwritten", () => {
  assert.equal(sameReminder(item, {...prompt}, 199), true);
  assert.equal(sameReminder(item, prompt, 200), false);
  for (const change of [{until: 0}, {until: 220}, {updated: 12}, {revision: 3},
    {kind: "draft"}, {severity: 2}]) {
    assert.equal(sameReminder({...item, prompt: {...prompt, ...change}}, prompt, 120), false);
  }
});

test("only currently actionable tasks are eligible, including stable monitor heartbeats", () => {
  const alert = {...prompt, kind: "alert", updated: 0, until: 0};
  const monitor = {...item, assignee: "", alert: true, updated: 120, prompt: alert};
  assert.equal(sameReminder(monitor, alert, 121), true);
  assert.equal(sameReminder({...monitor, observation: {since: 120}}, alert, 121), false);
  for (const changed of [undefined, {...item, closed: true}, {...item, assignee: "other"}, {...item, prompt: undefined}]) {
    assert.equal(sameReminder(changed, prompt, 121), false);
  }
  const follow = {...prompt, kind: "follow_up"};
  assert.equal(sameReminder({...item, prompt: follow}, follow, 121), false);
});
