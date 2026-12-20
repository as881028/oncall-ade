"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const {execFileSync, execFile} = require("node:child_process");
const {promisify} = require("node:util");
const run = promisify(execFile);

const feeder = require.resolve("../scripts/release-feed.cjs");
const publisher = require.resolve("../scripts/publish-gitlab.cjs");
const root = "/gitlab/api/v4/projects/17";
const newest = root + "/releases?order_by=released_at&sort=desc&per_page=1";
const registry = root + "/packages/generic/oncall-ade/2.81.0/";
const mac = "oncall-ade-2.81.0-macos-aarch64.pkg";
const deb = "oncall-ade-2.81.0-linux-x86_64.deb";
const release = {version: "2.81.0", title: "工作區更新", changes: ["顯示版本", "檢查更新"]};

async function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ade gitlab "));
  t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
  const secret = crypto.randomBytes(24).toString("hex");
  const file = name => path.join(tmp, name);
  const key = file("key.pem"), feed = file("feed");
  const sign = (...args) => execFileSync(process.execPath, [feeder, ...args], {encoding: "utf8", env: {}});
  const pub = sign("keygen", key).trim();
  fs.writeFileSync(file("versions.json"), JSON.stringify([release]));
  fs.writeFileSync(file("app.pkg"), crypto.randomBytes(180724));
  fs.writeFileSync(file("app.deb"), "synthetic Ubuntu");
  sign("publish", "--key", key, "--out", feed, "--notes", file("versions.json"),
    "macos-aarch64=" + file("app.pkg"), "linux-x86_64=" + file("app.deb"));
  const state = {requests: [], blobs: new Map(), auth: "private-token"};
  const server = http.createServer(async (req, res) => {
    const reply = (status, body = "") => {
      res.writeHead(status);
      res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    state.requests.push(req.method + " " + req.url);
    if (req.headers[state.auth] !== secret || req.url.includes(secret)) return reply(401, secret);
    if (state.redirect) {
      res.writeHead(302, {Location: state.redirect});
      return res.end(secret);
    }
    if (req.url.startsWith(registry)) {
      const name = req.url.slice(registry.length);
      if (req.method === "GET")
        return state.blobs.has(name) ? reply(200, state.blobs.get(name)) : reply(404);
      if (req.method === "PUT") {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        if (name === state.fault) return reply(503, secret);
        state.blobs.set(name, name === state.corrupt ? Buffer.from("damaged") : Buffer.concat(chunks));
        return reply(201);
      }
    }
    if (req.url === root + "/releases/permalink/latest") {
      if (!state.latest) return reply(404);
      res.writeHead(302, {Location: root + "/releases/" + state.latest.tag_name});
      return res.end();
    }
    if (req.url === newest && req.method === "GET")
      return reply(200, state.list ?? (state.latest ? [state.latest] : []));
    if (req.url === root + "/releases/v2.81.0" && req.method === "GET")
      return state.release ? reply(200, state.release) : reply(404);
    if (req.url === root + "/releases" && req.method === "POST") {
      let data = "";
      for await (const chunk of req) data += chunk;
      const entry = JSON.parse(data);
      state.submitted = entry;
      state.release = {...entry, assets: {links: entry.assets.links.map(({direct_asset_path, ...link}) => ({
        ...link, direct_asset_url: "https://example.invalid/project/-/releases/v2.81.0/downloads" + direct_asset_path,
      }))}};
      return reply(201, state.release);
    }
    reply(400, secret);
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = "http://127.0.0.1:" + server.address().port + "/gitlab";
  async function publish(ok, {env = {}, args} = {}) {
    const cli = args || ["--url", url, "--project", "17", "--public-key", pub];
    const result = await run(process.execPath, [publisher, "--feed", feed, ...cli],
      {env: {ADE_GITLAB_TOKEN: secret, ...env}, timeout: 15000}).catch(e => e);
    const output = result.stdout + result.stderr;
    assert.ok(!output.includes(secret) && !output.includes(tmp));
    assert.equal(result.code ?? 0, ok ? 0 : 1, output);
    return output;
  }
  return {state, feed, url, publish, pub, secret};
}

test("發布正式版號、更新說明與兩平台套件，重跑不重複寫入", async t => {
  const {state, feed, url, publish} = await fixture(t);
  assert.match(await publish(true), /v2\.81\.0/);
  assert.deepEqual([...state.blobs.keys()], [deb, mac, "latest.json"]);
  for (const [name, body] of state.blobs) assert.deepEqual(body, fs.readFileSync(path.join(feed, name)));
  const {tag_name, ref, name, description, assets} = state.submitted;
  assert.equal(tag_name, "v2.81.0");
  assert.equal(ref, "main");
  assert.equal(name, "v2.81.0 · 工作區更新");
  assert.equal(description, "工作區更新\n\n- 顯示版本\n- 檢查更新");
  for (const item of assets.links) {
    assert.ok(state.blobs.has(item.name));
    assert.equal(item.link_type, "package");
    assert.equal(item.direct_asset_path, "/" + item.name);
    assert.equal(item.url, url + registry.slice("/gitlab".length) + item.name);
  }
  assert.equal(assets.links.length, 3);
  state.requests.length = 0;
  await publish(true);
  assert.ok(state.requests.every(req => req.startsWith("GET ")));
  state.release.description = "與簽章版本不同的內容";
  assert.match(await publish(false), /同版 Release/);
  assert.ok(state.requests.every(req => req.startsWith("GET ")));
});

test("CI 只發布相符標籤，中斷後只補上尚未完成的套件", async t => {
  const {state, publish, url, pub, secret} = await fixture(t);
  const env = {CI_SERVER_URL: url, CI_PROJECT_ID: "17", CI_COMMIT_TAG: "v2.80.0",
    CI_JOB_TOKEN: secret, ADE_GITLAB_TOKEN: "", ADE_UPDATE_PUBLIC_KEY: pub};
  const args = ["--ref", "c".repeat(40)];
  state.auth = "job-token";
  assert.match(await publish(false, {args, env}), /標籤/);
  assert.equal(state.requests.length, 0);
  env.CI_COMMIT_TAG = "v2.81.0";
  state.fault = mac;
  assert.match(await publish(false, {args, env}), /503/);
  assert.equal(state.release, undefined);
  assert.deepEqual([...state.blobs.keys()], [deb]);
  state.fault = undefined;
  state.requests.length = 0;
  await publish(true, {args, env});
  assert.equal(state.submitted.ref, args[1]);
  assert.ok(!state.requests.includes("PUT " + registry + deb));
});

test("已有 Release 時避開永久連結的 302，依發布時間取最新一筆", async t => {
  const {state, publish} = await fixture(t);
  state.latest = {tag_name: "v2.80.0"};
  await publish(true);
  assert.ok(state.requests.includes("GET " + newest));
  assert.ok(!state.requests.some(r => r.includes("permalink")));
  assert.equal(state.submitted.tag_name, "v2.81.0");
  state.requests.length = 0;
  await publish(true);
  assert.ok(state.requests.every(r => r.startsWith("GET ") && !r.includes("permalink")));
});

test("回傳異常清單時不視為首次發布", async t => {
  const {state, publish} = await fixture(t);
  for (state.list of [{tag_name:"v2.100.0"}, [null], [{}]]) {
    assert.match(await publish(false), /清單/);
  }
  assert.ok(state.requests.every(r => r.startsWith("GET ")));
});

test("禁止降版和同版衝突，讀回失敗不建立 Release", async t => {
  const {state, publish} = await fixture(t);
  state.latest = {tag_name: "v2.100.0"};
  assert.match(await publish(false), /舊版/);
  state.latest = {tag_name: "v2.9.0"};
  state.blobs.set(mac, Buffer.from("other version"));
  assert.match(await publish(false), /遠端同版/);
  assert.ok(state.requests.every(req => req.startsWith("GET ")));
  state.blobs.clear();
  state.corrupt = deb;
  assert.match(await publish(false), /遠端同版/);
  assert.equal(state.release, undefined);
  assert.ok(!state.blobs.has("latest.json"));
});

test("未驗證簽章、本機套件損壞與不安全網址皆在傳輸前停止", async t => {
  const {state, publish, feed, url, pub} = await fixture(t);
  const args = base => ["--url", base, "--project", "17", "--public-key", pub];
  for (const invalid of ["http://internal.invalid", "http://127.0.0.1", url + "?query",
    url.replace("127.0.0.1", "user:pass@127.0.0.1")])
    assert.match(await publish(false, {args: args(invalid)}), /HTTPS/);
  const file = path.join(feed, "latest.json");
  const original = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, original.replace("2.81.0", "2.81.1"));
  assert.match(await publish(false), /簽章/);
  fs.writeFileSync(file, original);
  fs.appendFileSync(path.join(feed, mac), "damaged");
  assert.match(await publish(false), /本機套件/);
  assert.equal(state.requests.length, 0);
});

test("授權被拒絕或發生轉址時停止，回應內容和憑證不進輸出", async t => {
  const {state, publish, url} = await fixture(t);
  assert.match(await publish(false, {env: {ADE_GITLAB_TOKEN: "other"}}), /401/);
  state.redirect = url + "/other";
  assert.match(await publish(false), /302/);
  assert.equal(state.requests.length, 2);
  assert.ok(state.requests.every(req => req.startsWith("GET ")));
});
