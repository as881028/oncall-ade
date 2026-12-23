import {build} from "esbuild";
import {copyFileSync, rmSync} from "node:fs";

// Test entry points share the application modules, but are only imported in a
// test workspace. Old hashed chunks must not accumulate in the Tauri binary.
rmSync("dist/chunks", {recursive:true, force:true});
const {metafile} = await build({
  entryPoints:{app:"src/main.tsx"}, outdir:"dist", chunkNames:"chunks/[name]-[hash]",
  bundle:true, minify:true, charset:"utf8", splitting:true, format:"esm", metafile:true,
});
copyFileSync("index.html", "dist/index.html");
copyFileSync("src-tauri/icons/32x32.png", "dist/icon.png");

// Count the complete startup graph, including the dictionary and React.
const startup = new Set(["dist/app.js"]);
let bytes = 0;
for (const path of startup) {
  const output = metafile.outputs[path];
  if (Object.keys(output.inputs).some(input => input.startsWith("src/test"))) {
    throw Error("Desktop test code reached the application entry: " + path);
  }
  bytes += output.bytes;
  for (const dep of output.imports) {
    if (dep.kind === "import-statement") startup.add(dep.path);
  }
}
console.log("Application JavaScript:", bytes, "bytes in", startup.size, "files");
