// Used by node tests/company-assignments.cjs --investigate. These synthetic
// responses never leave the shared 127.0.0.1 model and MCP test listener.
const assert = require("node:assert/strict");

module.exports = function investigationFixture(first, second) {
  const tool = {
    name:"read_incident", annotations:{readOnlyHint:true, destructiveHint:false},
    inputSchema:{type:"object", properties:{question:{type:"string"}}, required:["question"]},
  };
  const evidence = n => first.id + " 延遲 " + (400 + n) + " ms";
  const result = n => "第 " + n + " 次核對，付款服務延遲";
  const rounds = 4;
  let n = 0, released = 0, phase = "plan", question, finish;
  function respond(res, answer) {
    res.writeHead(200, {"Content-Type":"application/json"});
    res.end(JSON.stringify({choices:[{finish_reason:"stop",message:{content:JSON.stringify(answer)}}]}));
  }
  // In either arrival order, hold the worker response until the WebView
  // observes a running Ticket. A fast local machine cannot skip that assertion.
  function flush() {
    if (!finish || released !== n) return;
    respond(finish, {結論:result(n), 缺口:"未確認影響範圍", 下一步:"與 User 核對"});
    finish = undefined;
    phase = "plan";
  }
  return {
    tool,
    complete(body, res) {
      assert.equal(body.model, "investigation-fixture");
      assert.equal(body.stream, false);
      const [policy, operator] = body.messages;
      const input = JSON.parse(operator.content);
      assert.ok(!operator.content.includes(second.id) && !operator.content.includes(second.title),
        "Another Ticket entered the model context");
      if (phase === "plan") {
        assert.ok(++n <= rounds, "Extra dispatch");
        assert.match(policy.content, /主 Agent/);
        question = input.question;
        assert.ok(question.includes(first.id), "Missing explicit Ticket scope");
        assert.deepEqual(input.tools, [tool.name]);
        assert.deepEqual(input.sources, ["Jira " + first.id]);
        phase = "read";
        return respond(res, {delegate:true, tool:tool.name});
      }
      assert.equal(phase, "worker");
      assert.match(policy.content, /子 Agent/);
      assert.equal(input.role, "investigation");
      assert.equal(input.question, question);
      assert.equal(input.sources["MCP " + tool.name], evidence(n));
      assert.ok(input.sources["Jira " + first.id]?.includes(first.title));
      phase = "running";
      finish = res;
      flush();
    },
    read(args) {
      assert.equal(phase, "read");
      assert.deepEqual(args, {question});
      phase = "worker";
      return {isError:false, content:[{type:"text", text:evidence(n)}]};
    },
    release(step) {
      assert.equal(step, 60 + ++released);
      flush();
    },
    verify(db, calls) {
      assert.equal(n, rounds);
      assert.equal(released, rounds);
      assert.equal(phase, "plan");
      assert.equal(calls, 2 * rounds);
      const session = id => JSON.parse(db.prepare("SELECT body FROM cases WHERE id=?").get(id).body).sessions;
      const {standard} = session(first.id);
      assert.equal(standard.state, "done");
      assert.equal(standard.turns.length, rounds);
      standard.turns.forEach((turn, i) => {
        assert.equal(turn.answer, result(i + 1));
        assert.ok(turn.evidence.some(line => line.includes(evidence(i + 1))));
      });
      assert.deepEqual(session(second.id), {});
      console.log("PASS company Ticket card double click, chat, scoped question, detail button: 4 plans, 4 MCP reads, 4 workers, 4 persisted results, no extra model calls or Jira writes");
    },
  };
};
