// Publish a signed release-feed.cjs directory. GitLab CI serializes this job
// with a resource group. Use the same single-writer policy for manual releases.
"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const usage = "node scripts/publish-gitlab.cjs --feed <dir> [--url <GitLab URL>] [--project <ID>] [--public-key <hex>] [--ref main]";
const versionPattern = /^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/;
class ReleaseError extends Error {}
function check(condition, message = usage) {
  if (!condition) throw new ReleaseError(message);
}

function options(args, env) {
  const flags = new Map();
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i], value = args[i + 1];
    check(["--feed", "--url", "--project", "--public-key", "--ref"].includes(flag) &&
      !flags.has(flag) && value && !value.startsWith("--"));
    flags.set(flag, value);
  }
  const feed = flags.get("--feed");
  const url = flags.get("--url") || env.CI_SERVER_URL;
  const project = flags.get("--project") || env.CI_PROJECT_ID;
  const key = flags.get("--public-key") || env.ADE_UPDATE_PUBLIC_KEY;
  check(feed && url && /^[1-9]\d*$/.test(project) && /^[a-fA-F0-9]{64}$/.test(key));
  const origin = new URL(url);
  const local = /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}(?:\/|$)/.test(url) &&
    origin.hostname === "127.0.0.1" && origin.port !== "0";
  check((origin.protocol === "https:" || local) &&
    !origin.username && !origin.password && !origin.search && !origin.hash && !/[\\\s]/.test(url),
    "請使用 HTTPS，僅允許明確指定連接埠的 127.0.0.1 使用 HTTP。");
  const token = env.ADE_GITLAB_TOKEN || env.CI_JOB_TOKEN;
  check(token && /^[\x21-\x7e]+$/.test(token), "請設定 ADE_GITLAB_TOKEN 或 CI_JOB_TOKEN。");
  const base = origin.href.replace(/\/+$/, "") + "/api/v4/projects/" + project;
  const auth = env.ADE_GITLAB_TOKEN ? {"PRIVATE-TOKEN": token} : {"JOB-TOKEN": token};
  return {feed, base, auth, key, ref: flags.get("--ref") || "main", tag: env.CI_COMMIT_TAG};
}

async function matches(stream, expected) {
  const hash = crypto.createHash("sha256");
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > expected.size) return false;
    hash.update(chunk);
  }
  return size === expected.size && hash.digest("hex") === expected.sha256;
}

async function loadFeed({feed, key, base, ref, tag}) {
  const latest = path.join(feed, "latest.json");
  const stat = fs.lstatSync(latest);
  check(stat.isFile() && stat.size <= 65536, "更新清單格式錯誤。");
  const raw = fs.readFileSync(latest);
  const {payload, signature} = JSON.parse(raw);
  const publicKey = crypto.createPublicKey({format: "jwk", key: {
    kty: "OKP", crv: "Ed25519", x: Buffer.from(key, "hex").toString("base64url"),
  }});
  check(typeof payload === "string" && /^[0-9a-f]{128}$/.test(signature) &&
    crypto.verify(null, Buffer.from(payload), publicKey, Buffer.from(signature, "hex")),
    "更新清單未通過簽章驗證。");
  const {product, release, packages} = JSON.parse(payload);
  const {title, version, changes} = release;
  const valid = (s, max) => typeof s === "string" && s && s.trim() === s &&
    !/[\p{Cc}\p{Cs}]/u.test(s) && [...s].length <= max;
  check(product === "local.oncall.ade.desktop" && typeof version === "string" &&
    versionPattern.test(version) && version.split(".").every(n => +n <= 0xffffffff) &&
    valid(title, 100) && Array.isArray(changes) && changes.length > 0 && changes.length <= 12 &&
    changes.every(s => valid(s, 300)) && Object.keys(packages).length, "產品、版本、套件或說明無效。");
  const tag_name = "v" + version;
  check(!tag || tag === tag_name, "CI 標籤必須符合更新清單版本。");
  const files = [];
  for (const [platform, pkg] of Object.entries(packages)) {
    check(/^(macos|linux)-(aarch64|x86_64)$/.test(platform) &&
      Number.isSafeInteger(pkg.size) && pkg.size > 0 && pkg.size <= 256 * 1024 * 1024 &&
      /^[a-f0-9]{64}$/.test(pkg.sha256), "套件資訊無效。");
    const ext = platform.startsWith("macos-") ? ".pkg" : ".deb";
    const name = "oncall-ade-" + version + "-" + platform + ext;
    const source = path.join(feed, name);
    check(fs.lstatSync(source).isFile(), "套件必須為一般檔案。");
    const body = await fs.openAsBlob(source, {type: "application/octet-stream"});
    check(body.size === pkg.size && await matches(body.stream(), pkg), "本機套件與已簽章的更新清單不符。");
    files.push({name, body, ...pkg});
  }
  files.push({name: "latest.json", size: raw.length, sha256: crypto.createHash("sha256").update(raw).digest("hex"),
    body: new Blob([raw], {type: "application/octet-stream"})});
  const links = files.map(file => {
    const {name} = file;
    file.url = base + "/packages/generic/oncall-ade/" + version + "/" + name;
    return {name, url: file.url, link_type: "package", direct_asset_path: "/" + name};
  });
  const description = title + "\n\n" + changes.map(change => "- " + change).join("\n");
  return {files, release: {tag_name, name: tag_name + " · " + title, description, ref, assets: {links}}};
}

function sameRelease(current, expected) {
  const links = current?.assets?.links;
  check(current?.tag_name === expected.tag_name && current.name === expected.name &&
    current.description === expected.description && Array.isArray(links) &&
    links.length === expected.assets.links.length &&
    expected.assets.links.every(item => links.some(link => link.url === item.url &&
      link.name === item.name && link.link_type === item.link_type &&
      (link.direct_asset_path === item.direct_asset_path ||
        link.direct_asset_url?.endsWith("/downloads" + item.direct_asset_path)))),
    "GitLab 同版 Release 的說明或檔案連結不符，請確認發布內容並使用新版本。");
}

async function publish(opts) {
  const {files, release} = await loadFeed(opts);
  const releases = opts.base + "/releases";
  const endpoint = releases + "/" + release.tag_name;
  async function request(url, method = "GET", body) {
    const headers = {...opts.auth};
    if (method === "POST") headers["Content-Type"] = "application/json";
    // Never forward GitLab credentials to an asset redirect or a login page.
    const res = await fetch(url, {method, headers, body, redirect: "manual", signal: AbortSignal.timeout(240000)});
    if (method === "GET" && res.status === 200) return res;
    await res.body?.cancel();
    if (method === "GET" && res.status === 404) return null;
    if ((method === "PUT" && res.status === 201) ||
        (method === "POST" && [201, 409].includes(res.status))) return;
    throw new ReleaseError("GitLab " + method + " 失敗，HTTP " + res.status + "。請確認權限、路徑和發布限制。");
  }
  async function readRelease(url) {
    const res = await request(url);
    return res && await res.json();
  }
  async function exists(file) {
    const res = await request(file.url);
    if (!res) return false;
    check(await matches(res.body, file), "遠端同版檔案內容不符，已停止發布。");
    return true;
  }

  const previous = await readRelease(endpoint);
  if (previous) sameRelease(previous, release);
  else {
    // GitLab CE redirects /permalink/latest once a release exists. Read the
    // first entry directly without following redirects with an access token.
    const list = await readRelease(releases + "?order_by=released_at&sort=desc&per_page=1");
    check(Array.isArray(list) && list.length <= 1 &&
      (!list.length || (typeof list[0]?.tag_name === "string" && list[0].tag_name.length)),
      "無法確認 GitLab 已發布版本清單，已停止發布。");
    const [latest] = list;
    if (latest?.tag_name.startsWith("v") && versionPattern.test(latest.tag_name.slice(1))) {
      const from = latest.tag_name.slice(1).split(".").map(Number);
      const to = release.tag_name.slice(1).split(".").map(Number);
      const index = to.findIndex((n, i) => n !== from[i]);
      check(index >= 0 && to[index] > from[index], "禁止將舊版重新發布為最新版本。");
    }
  }
  // Check all existing blobs before the first write. A failed pipeline can
  // safely resume, including after a successful upload with a lost response.
  const missing = [];
  for (const file of files) if (!await exists(file)) missing.push(file);
  for (const file of missing) {
    await request(file.url, "PUT", file.body);
    check(await exists(file), "上傳後找不到套件，請重新執行發布。");
  }
  if (!previous) {
    await request(releases, "POST", JSON.stringify(release));
    sameRelease(await readRelease(endpoint), release);
  }
  console.log("已核對 GitLab Release " + release.tag_name + " 和 " + files.length + " 份檔案。");
}

(async () => publish(options(process.argv.slice(2), process.env)))().catch(error => {
  // Do not print response bodies, request headers, paths, or parser diagnostics.
  console.error(error instanceof ReleaseError ? error.message : "發布失敗，請核對簽章清單、套件及 GitLab 連線。");
  process.exitCode = 1;
});
