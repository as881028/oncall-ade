// Local stdio MCP with two read-only tools. The test records the process IDs
// at startup to check for leaked OpenCode and MCP processes after shutdown.
require("node:fs").appendFileSync(process.argv[2], process.ppid + " " + process.pid + "\n");
const lines = require("node:readline").createInterface({ input: process.stdin });
const tools = ["ticket", "monitor"].map(name => ({
  name, description: "Read synthetic " + name,
  annotations: { readOnlyHint: true, destructiveHint: false },
  inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
}));
lines.on("line", line => {
  const { id, method, params } = JSON.parse(line);
  if (id == null) return;
  let result;
  if (method === "initialize") {
    result = {
      protocolVersion: params.protocolVersion, capabilities: { tools: {} },
      serverInfo: { name: "desk", version: "1.0.0" },
    };
  } else if (method === "tools/list") result = { tools };
  else if (method === "tools/call") {
    const issue = params.arguments.id;
    const duration = ["OPS-402", "REL-4827"].includes(issue) ? 608 : 231;
    const text = params.name === "ticket" ? issue + " 工單延遲" : issue + " 監控 " + duration + "ms";
    result = { content: [{ type: "text", text }] };
  } else if (method === "ping") result = {};
  else {
    console.log(JSON.stringify({ id, jsonrpc: "2.0", error: { code: -32601, message: "No method" } }));
    return;
  }
  console.log(JSON.stringify({ id, result, jsonrpc: "2.0" }));
});
