// Offline release station. The private key never travels to a desktop or an update share.
"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

// Native realpath also resolves filename casing on case-insensitive macOS volumes.
const canonical = fs.realpathSync.native;
const root = canonical(path.join(__dirname, ".."));
const product = "local.oncall.ade.desktop";
const usage = `node scripts/release-feed.cjs keygen /private/path/signing.pem
node scripts/release-feed.cjs publish --key /private/path/signing.pem --out /share/updates [--notes releases.json] macos-aarch64=app.pkg linux-x86_64=app.deb`;
const extensions = new Map([
  ["macos-aarch64", ".pkg"], ["macos-x86_64", ".pkg"],
  ["linux-aarch64", ".deb"], ["linux-x86_64", ".deb"],
]);

class InputError extends Error {}
function requireInput(ok, message = usage) {
  if (!ok) throw new InputError(message);
}

function inside(dir, file) {
  const rel = path.relative(dir, file);
  return rel !== ".." && !rel.startsWith(".." + path.sep);
}

function keyPath(name) {
  // Resolve the parent first so an alias for the checkout cannot bypass this check.
  const file = path.join(canonical(path.dirname(name)), path.basename(name));
  requireInput(!inside(root, file) && !inside(root, path.resolve(name)), "私鑰必須存放在專案外。");
  return file;
}

function generate(name) {
  const file = keyPath(name);
  const {privateKey, publicKey} = crypto.generateKeyPairSync("ed25519");
  const pem = privateKey.export({type: "pkcs8", format: "pem"});
  fs.writeFileSync(file, pem, {flag: "wx", mode: 0o600});
  console.log(Buffer.from(publicKey.export({format: "jwk"}).x, "base64url").toString("hex"));
}

function readKey(file) {
  const stat = fs.lstatSync(file);
  requireInput(stat.isFile() && stat.nlink === 1 && !(stat.mode & 0o077) && stat.size < 16384,
    "請使用無連結且僅擁有者可讀取的私鑰檔。");
  const key = crypto.createPrivateKey({key: fs.readFileSync(file), format: "pem", type: "pkcs8"});
  requireInput(key.asymmetricKeyType === "ed25519", "需要 Ed25519 私鑰。");
  return key;
}

function version(value) {
  requireInput(typeof value === "string" && /^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(value),
    "版本必須為三段數字，不能有前導零。");
  const parts = value.split(".").map(Number);
  requireInput(parts.every(n => n <= 0xffffffff), "版本數字超出範圍。");
  return parts;
}

function notes(file) {
  const list = JSON.parse(fs.readFileSync(file, "utf8"));
  const entry = Array.isArray(list) && list[0];
  const valid = (s, max) => typeof s === "string" && s && s === s.trim() &&
    !/[\p{Cc}\p{Cs}]/u.test(s) && [...s].length <= max;
  requireInput(entry && valid(entry.title, 100) && Array.isArray(entry.changes) &&
    entry.changes.length >= 1 && entry.changes.length <= 12 && entry.changes.every(s => valid(s, 300)),
    "請核對第一筆版本說明的標題和更新內容。");
  version(entry.version);
  return {version: entry.version, title: entry.title, changes: entry.changes};
}

function options(args) {
  const flags = new Map();
  const sources = new Map();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (["--key", "--out", "--notes"].includes(arg)) {
      requireInput(!flags.has(arg) && args[i + 1] && !args[i + 1].startsWith("--"));
      flags.set(arg, args[++i]);
    } else {
      const sep = arg.indexOf("=");
      const platform = arg.slice(0, sep), source = arg.slice(sep + 1);
      requireInput(sep > 0 && extensions.has(platform) && !sources.has(platform) &&
        path.extname(source) === extensions.get(platform), "請核對平台、套件副檔名及重複項目。");
      sources.set(platform, source);
    }
  }
  requireInput(flags.has("--key") && flags.has("--out") && sources.size);
  const file = keyPath(flags.get("--key"));
  const key = readKey(file);
  for (const source of sources.values()) {
    requireInput(canonical(source) !== canonical(file), "私鑰不能作為安裝套件。");
  }
  const release = notes(flags.get("--notes") || path.join(root, "apps/desktop/releases.json"));
  fs.mkdirSync(flags.get("--out"), {recursive: true});
  const out = canonical(flags.get("--out"));
  requireInput(!inside(out, file), "私鑰必須留在更新目錄之外。");
  return {key, out, release, sources};
}

function packageSize(file) {
  const stat = fs.lstatSync(file);
  requireInput(stat.isFile() && stat.size > 0 && stat.size <= 256 * 1024 * 1024,
    "套件必須為非空的一般檔案，最多 256 MiB。");
  return stat.size;
}

function digest(file) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let n;
    while ((n = fs.readSync(fd, buf))) hash.update(buf.subarray(0, n));
    return hash.digest("hex");
  } finally {
    fs.closeSync(fd);
  }
}

function checkPrevious(latest, payload, key, current) {
  if (!fs.existsSync(latest)) return;
  const stat = fs.lstatSync(latest);
  requireInput(stat.isFile() && stat.size <= 65536, "既有版本清單格式錯誤。");
  const old = JSON.parse(fs.readFileSync(latest, "utf8"));
  requireInput(typeof old.payload === "string" && /^[0-9a-f]{128}$/.test(old.signature) &&
    crypto.verify(null, Buffer.from(old.payload), crypto.createPublicKey(key), Buffer.from(old.signature, "hex")),
    "既有版本清單未通過簽章驗證。");
  const previous = JSON.parse(old.payload);
  requireInput(previous.product === product, "既有清單屬於其他產品。");
  const from = version(previous.release.version), to = version(current);
  const change = to.findIndex((n, i) => n !== from[i]);
  requireInput(change < 0 ? payload === old.payload : to[change] > from[change],
    "禁止降版或變更相同版本的內容，請提高版本號。");
}

function publish({key, out, release, sources}) {
  // One writer per share. Keep staging on the same filesystem for atomic rename.
  const staging = path.join(out, ".oncall-ade-publishing");
  const latest = path.join(out, "latest.json");
  fs.mkdirSync(staging, {mode: 0o700});
  try {
    const packages = {}, pending = [];
    for (const platform of [...sources.keys()].sort()) {
      const name = `oncall-ade-${release.version}-${platform}${extensions.get(platform)}`;
      const staged = path.join(staging, name), target = path.join(out, name);
      const source = sources.get(platform);
      const size = packageSize(source);
      fs.copyFileSync(source, staged, fs.constants.COPYFILE_EXCL);
      requireInput(packageSize(staged) === size, "複製期間套件已變動。");
      const sha256 = digest(staged);
      packages[platform] = {size, sha256};
      if (fs.existsSync(target)) {
        requireInput(packageSize(target) === size && digest(target) === sha256, "拒絕覆寫同名異版套件。");
      } else {
        pending.push([staged, target]);
      }
    }
    const payload = JSON.stringify({product, release, packages});
    checkPrevious(latest, payload, key, release.version);
    const signature = crypto.sign(null, Buffer.from(payload), key).toString("hex");
    const next = path.join(staging, "latest.json");
    fs.writeFileSync(next, JSON.stringify({payload, signature}) + "\n", {flag: "wx"});
    for (const [staged, target] of pending) fs.renameSync(staged, target);
    fs.renameSync(next, latest);
    console.log(`已產生 ${release.version} 更新清單及 ${sources.size} 份套件。`);
  } finally {
    fs.rmSync(staging, {recursive: true, force: true});
  }
}

try {
  const [command, ...args] = process.argv.slice(2);
  if (command === "keygen" && args.length === 1) generate(args[0]);
  else if (command === "publish") publish(options(args));
  else throw new InputError(usage);
} catch (error) {
  // File and JSON parser errors can include paths, key material or private release notes.
  console.error(error instanceof InputError ? error.message :
    error.code === "EEXIST" ? "目標已存在或發布鎖尚未解除。" : "無法產生更新，請核對檔案格式、路徑及權限。");
  process.exitCode = 1;
}
