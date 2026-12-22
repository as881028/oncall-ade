// Synthetic MCP descendant in the inherited ADE-owned process group.
// No network, data, or new process group; intentionally requires escalation.
process.on("SIGTERM",()=>{});
require("node:fs").appendFileSync(process.argv[2],process.pid+"\n");
setInterval(()=>{},1000);
