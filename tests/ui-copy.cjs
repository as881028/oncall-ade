// Keep operational labels independent of the data provider. Exclude saved content and docs.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = path.join(__dirname, "..");
for (const dir of [
  "apps/desktop/src",
  "apps/desktop/src-tauri/src",
  "prototype",
]) {
  for (const name of fs.readdirSync(path.join(root, dir), {
    recursive: true,
  })) {
    if (!/\.(tsx?|js|rs|html|m)$/.test(name) || name === "tests.rs") continue;
    const file = path.join(dir, name);
    const lines = fs.readFileSync(path.join(root, file), "utf8").split("\n");
    lines.forEach((line, i) => {
      if (!line.trimStart().startsWith("//")) {
        assert.doesNotMatch(line, /模擬|演練|合成資料/, file + ":" + (i + 1));
      }
    });
  }
}
for (const name of ["AgentChat", "Requests", "main"]) {
  const ui = fs
    .readFileSync(path.join(root, "apps/desktop/src", name + ".tsx"), "utf8")
    .split("createRoot(document")[0];
  if (name !== "main") assert.doesNotMatch(ui, /PreviewTools/);
  assert.doesNotMatch(
    ui,
    /本機情境|新增派單|新增提問|監控情境|開啟首張練習單|demo_assign|["']demo_outage["']|send_preview|watch_start|watch_gap|short_budget|act\("proof"|act\("close"/,
  );
}
console.log("PASS UI copy");
