import { permitted } from "./privacy.mjs";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { evaluate, metrics } from "./evaluation.mjs";

export function service(file, users) {
  const db = new DatabaseSync(file);
  db.exec(
    "CREATE TABLE IF NOT EXISTS events (owner TEXT, k TEXT, id TEXT, body TEXT, PRIMARY KEY(owner,k))",
  );
  const insert = db.prepare(
    "INSERT INTO events VALUES(?,?,?,?) ON CONFLICT(owner,k) DO NOTHING",
  );
  const byKey = db.prepare("SELECT body FROM events WHERE owner=? AND k=?");

  // Each event is immediately visible to its author. A closure creates new
  // visibility entries for older records without invalidating anyone's cursor.
  db.exec(`
    CREATE INDEX IF NOT EXISTS events_by_case ON events(id);
    CREATE TABLE IF NOT EXISTS feed(seq INTEGER PRIMARY KEY, event_id INTEGER, shared INTEGER, UNIQUE(event_id,shared));
    CREATE TABLE IF NOT EXISTS resolved(id TEXT PRIMARY KEY);
    CREATE TRIGGER IF NOT EXISTS on_record AFTER INSERT ON events BEGIN
      INSERT INTO feed(event_id,shared) VALUES(new.rowid,0);
      INSERT OR IGNORE INTO resolved SELECT new.id WHERE json_extract(new.body,'$.kind')='closed';
      INSERT OR IGNORE INTO feed(event_id,shared) SELECT rowid,1 FROM events
       WHERE id=new.id AND (rowid=new.rowid OR json_extract(new.body,'$.kind')='closed')
       AND EXISTS(SELECT 1 FROM resolved WHERE id=new.id);
    END;
    INSERT OR IGNORE INTO resolved SELECT id FROM events WHERE json_extract(body,'$.kind')='closed';
    INSERT OR IGNORE INTO feed(event_id,shared) SELECT rowid,0 FROM events ORDER BY rowid;
    INSERT OR IGNORE INTO feed(event_id,shared) SELECT rowid,1 FROM events WHERE id IN (SELECT id FROM resolved) ORDER BY rowid;
  `);
  const page =
    db.prepare(`SELECT f.seq,e.owner,e.body FROM feed f JOIN events e ON e.rowid=f.event_id
      WHERE f.seq>? AND ((f.shared=0 AND e.owner=?) OR (f.shared=1 AND e.owner<>?))
      ORDER BY f.seq LIMIT 50`);
  const rated =
    db.prepare(`SELECT body FROM events WHERE (owner=? OR id IN (SELECT id FROM resolved))
      AND (id LIKE 'DEMO-%' OR id LIKE 'PRACTICE-%')
      AND json_extract(body,'$.kind') IN ('analysis','reply','correction','proof') ORDER BY rowid`);
  const cache = new Map();
  function ratings(user) {
    if (cache.has(user)) return cache.get(user);
    const groups = new Map(),
      revisions = [];
    for (const { body } of rated.iterate(user)) {
      const e = JSON.parse(body);
      let g = groups.get(e.id) ?? { latest: {}, score: {} };
      groups.set(e.id, g);
      if (
        e.kind === "analysis" &&
        (!e.data.first || e.data.round !== "standard")
      )
        continue;
      if (e.kind === "reply" && (!e.data.public || !e.data.substantive))
        continue;
      const old = g.latest[e.kind];
      if (old) {
        const cmp = e.time - old.time || e.key.localeCompare(old.key);
        if (e.kind === "analysis" ? cmp >= 0 : cmp < 0) continue;
      }
      g.latest[e.kind] = e;
      const score = evaluate(Object.values(g.latest));
      if (score.first && JSON.stringify(g.score) !== JSON.stringify(score))
        revisions.push({ id: e.id, trigger: e.key, ...score });
      g.score = score;
    }
    const scores = Array.from(groups, ([id, g]) => ({ id, ...g.score })).filter(
      (s) => s.first,
    );
    const result = {
      scores: scores.slice(-100),
      revisions: revisions.slice(-100),
      metrics: metrics(scores),
    };
    cache.set(user, result);
    return result;
  }
  const server = createServer(async (req, res) => {
    const send = (status, body = {}) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(body));
    };
    const user = users.get(req.headers.authorization);
    if (!user) return send(401);
    if (!/^\/v1\/records(?:\?after=\d{1,15})?$/.test(req.url)) return send(404);
    let after = Number(req.url.split("=")[1] ?? 0);
    try {
      if (req.method === "POST") {
        let raw = "";
        req.setEncoding("utf8");
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 65536) return send(413);
        }
        const e = JSON.parse(raw);
        if (
          typeof e.id !== "string" ||
          !/^[A-Z0-9-]+$/i.test(e.id ?? "") ||
          typeof e.key !== "string" ||
          !Number.isSafeInteger(e.time) ||
          ![
            "analysis",
            "failure",
            "closed",
            "reply",
            "proof",
            "correction",
            "comparison",
          ].includes(e.kind) ||
          !e.data ||
          !permitted(e)
        )
          return send(422);
        if (
          e.kind === "correction" &&
          !["Adopt", "Modify", "Reject"].includes(e.data.rating)
        )
          return send(422);
        if (e.kind === "analysis" && typeof e.data.turn?.answer !== "string")
          return send(422);
        if (
          e.kind === "reply" &&
          (typeof e.data.public !== "boolean" || typeof e.data.substantive !== "boolean" ||
            Object.keys(e.data).some(k => !["public", "substantive", "samePlan", "partial", "different", "difference"].includes(k)) ||
            ["samePlan", "partial", "different"].some(k => k in e.data && typeof e.data[k] !== "boolean") ||
            ("difference" in e.data && typeof e.data.difference !== "string"))
        )
          return send(422);
        const body = JSON.stringify(e);
        if (insert.run(user, e.key, e.id, body).changes) cache.clear();
        if (byKey.get(user, e.key).body !== body) return send(409);
        return send(200, { ack: e.key });
      }
      if (req.method !== "GET") return send(405);
      const rows = page.all(after, user, user);
      const events = rows.map(({ owner, body }) => ({
        ...JSON.parse(body),
        owner,
      }));
      send(200, {
        events,
        cursor: rows.at(-1)?.seq ?? after,
        ...ratings(user),
      });
    } catch {
      send(400);
    }
  });
  server.on("close", () => db.close());
  return server;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const key = process.env.ADE_DEMO_KEY;
  if (!key || key.length < 32)
    throw Error("Set a temporary ADE_DEMO_KEY of at least 32 characters");
  service(
    process.env.ADE_DEMO_DB || "demo.sqlite",
    new Map([["Bearer " + key, "demo"]]),
  ).listen(47831, "127.0.0.1", () =>
    console.log("Synthetic feedback listening on loopback:47831"),
  );
}
