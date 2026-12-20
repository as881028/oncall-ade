"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawnSync} = require("node:child_process");

const script = require.resolve("../scripts/release-feed.cjs");
const release = {version: "2.9.0", title: "值班工作區", changes: ["可在設定查看版本", "保留值班草稿"]};

function run(expectSuccess, ...args) {
  const {error, status, stdout, stderr} = spawnSync(process.execPath, [script, ...args], {encoding: "utf8"});
  assert.ifError(error);
  assert.doesNotMatch(stdout + stderr, /PRIVATE KEY|release-secret/);
  assert.equal(status, expectSuccess ? 0 : 1, stderr);
  if (!expectSuccess) assert.equal(stdout, "");
  return (expectSuccess ? stdout : stderr).trim();
}

function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ade release "));
  t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
  const file = name => path.join(tmp, name);
  const key = file("release-secret.pem"), out = file("updates");
  const notes = file("versions.json"), latest = path.join(out, "latest.json");
  const setRelease = entry => fs.writeFileSync(notes, JSON.stringify([entry]));
  setRelease(release);
  const hex = run(true, "keygen", key);
  const mac = file("Oncall ADE.pkg"), deb = file("ubuntu.deb");
  fs.writeFileSync(mac, "synthetic macOS");
  fs.writeFileSync(deb, "synthetic Ubuntu");
  const publish = (ok, ...args) => run(ok, "publish", "--key", key, "--out", out, "--notes", notes, ...args);
  return {hex, key, file, out, latest, setRelease, mac, deb, publish};
}

test("私鑰只建一次，限制路徑、權限及輸出內容", t => {
  const {hex, key, file, out, deb, publish} = fixture(t);
  assert.match(hex, /^[a-f0-9]{64}$/);
  assert.equal(fs.statSync(key).mode & 0o777, 0o600);
  const pem = fs.readFileSync(key, "utf8");
  assert.match(pem, /^-----BEGIN PRIVATE KEY-----/);
  run(false, "keygen", key);
  assert.equal(fs.readFileSync(key, "utf8"), pem);
  fs.symlinkSync(__dirname, file("checkout"));
  assert.match(run(false, "keygen", file("checkout/release-feed.cjs")), /專案外/);
  fs.chmodSync(key, 0o644);
  assert.match(publish(false, "linux-x86_64=" + deb), /擁有者/);
  fs.chmodSync(key, 0o600);
  assert.match(run(false, "publish", "--key", key, "--out", path.dirname(key),
    "--notes", file("versions.json"), "linux-x86_64=" + deb), /更新目錄/);
  fs.renameSync(key, file("key.pkg"));
  assert.match(run(false, "publish", "--key", file("key.pkg"), "--out", out,
    "macos-aarch64=" + file("key.pkg")), /私鑰/);
  if (fs.existsSync(file("KEY.pkg"))) {
    assert.match(run(false, "publish", "--key", file("KEY.pkg"), "--out", out,
      "--notes", file("versions.json"), "macos-aarch64=" + file("key.pkg")), /私鑰/);
  }
  assert.ok(!fs.existsSync(out));
});

test("四個平台的檔名、大小與雜湊符合已簽署的版本說明，重跑結果相同", t => {
  const {hex, mac, deb, publish, latest, out} = fixture(t);
  const files = {"macos-x86_64": mac, "linux-aarch64": deb, "macos-aarch64": mac, "linux-x86_64": deb};
  const args = Object.entries(files).map(([platform, file]) => platform + "=" + file);
  publish(true, ...args);
  const first = fs.readFileSync(latest, "utf8");
  const {payload, signature} = JSON.parse(first);
  const pub = crypto.createPublicKey({format: "jwk", key: {
    kty: "OKP", crv: "Ed25519", x: Buffer.from(hex, "hex").toString("base64url"),
  }});
  assert.match(signature, /^[a-f0-9]{128}$/);
  assert.ok(crypto.verify(null, Buffer.from(payload), pub, Buffer.from(signature, "hex")));
  const manifest = JSON.parse(payload);
  assert.equal(manifest.product, "local.oncall.ade.desktop");
  assert.deepEqual(manifest.release, release);
  assert.equal(fs.readdirSync(out).length, 5);
  for (const [platform, source] of Object.entries(files)) {
    const data = fs.readFileSync(source);
    assert.deepEqual(fs.readFileSync(path.join(out, "oncall-ade-2.9.0-" + platform + path.extname(source))), data);
    assert.deepEqual(manifest.packages[platform], {
      size: data.length, sha256: crypto.createHash("sha256").update(data).digest("hex"),
    });
  }
  publish(true, ...args.reverse());
  assert.equal(fs.readFileSync(latest, "utf8"), first);
});

test("未指定版本說明時只發布應用程式內建的第一筆", t => {
  const {mac, key, out, latest} = fixture(t);
  run(true, "publish", "--key", key, "--out", out, "macos-aarch64=" + mac);
  const {payload} = JSON.parse(fs.readFileSync(latest, "utf8"));
  const expected = require("../apps/desktop/releases.json")[0];
  assert.deepEqual(JSON.parse(payload).release, expected);
  assert.equal(expected.version, require("../apps/desktop/src-tauri/tauri.conf.json").version);
});

test("跨位數升版並保存前版，拒絕降版、同版不同內容及已被改寫的清單", t => {
  const {mac, latest, publish, setRelease, out} = fixture(t);
  const args = ["macos-aarch64=" + mac];
  publish(true, ...args);
  setRelease({...release, version: "2.10.0"});
  fs.writeFileSync(mac, "next");
  publish(true, ...args);
  assert.equal(fs.readFileSync(path.join(out, "oncall-ade-2.9.0-macos-aarch64.pkg"), "utf8"), "synthetic macOS");
  const previous = fs.readFileSync(latest, "utf8");
  setRelease({...release, version: "2.9.9"});
  assert.match(publish(false, ...args), /降版/);
  setRelease({...release, version: "2.10.0", title: "新標題"});
  assert.match(publish(false, ...args), /相同版本/);
  fs.writeFileSync(mac, "oops");
  assert.match(publish(false, ...args), /同名/);
  assert.equal(fs.readFileSync(path.join(out, "oncall-ade-2.10.0-macos-aarch64.pkg"), "utf8"), "next");
  assert.equal(fs.readFileSync(latest, "utf8"), previous);
  const tampered = previous.replace("2.10.0", "2.11.0");
  fs.writeFileSync(latest, tampered);
  setRelease({...release, version: "3.0.0"});
  assert.match(publish(false, ...args), /簽章/);
  assert.equal(fs.readFileSync(latest, "utf8"), tampered);
  assert.equal(fs.readdirSync(out).length, 3);
});

test("部分套件缺失、無效說明、重複平台或另一作業持鎖時不發布", t => {
  const {mac, deb, setRelease, publish, out} = fixture(t);
  const arg = "macos-aarch64=" + mac;
  for (const invalid of [
    {version: "2.01.0"}, {version: "2.1"}, {version: "2.1.0-beta"}, {version: "2.4294967296.0"},
    {title: " 值班"},
    {title: "站".repeat(101)}, {changes: [""]}, {changes: ["說明\n換行"]},
    {changes: ["值".repeat(301)]}, {changes: Array(13).fill("新功能")},
  ]) {
    setRelease({...release, ...invalid});
    publish(false, arg);
  }
  setRelease(release);
  publish(false, arg, arg);
  publish(false, "windows=" + mac);
  publish(false, "linux-x86_64=" + mac);
  fs.truncateSync(mac);
  publish(false, arg, "linux-aarch64=" + deb);
  assert.deepEqual(fs.readdirSync(out), []);
  fs.mkdirSync(path.join(out, ".oncall-ade-publishing"));
  assert.match(publish(false, "linux-aarch64=" + deb), /發布鎖/);
  assert.deepEqual(fs.readdirSync(out), [".oncall-ade-publishing"]);
});
