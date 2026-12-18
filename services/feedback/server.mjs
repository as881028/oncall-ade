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
  const list = db.prepare("SELECT owner,body FROM events ORDER BY rowid");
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
    if (req.url !== "/v1/records") return send(404);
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
          /password|token|bearer|private key|secret|api[-_]?key|authorization|密碼|權杖|私鑰/i.test(
            JSON.stringify(e),
          )
        )
          return send(422);
        if (
          e.kind === "correction" &&
          !["Adopt", "Modify", "Reject"].includes(e.data.rating)
        )
          return send(422);
        if (e.kind === "analysis" && typeof e.data.turn?.answer !== "string")
          return send(422);
        const body = JSON.stringify(e);
        insert.run(user, e.key, e.id, body);
        if (byKey.get(user, e.key).body !== body) return send(409);
        return send(200, { ack: e.key });
      }
      if (req.method !== "GET") return send(405);
      const rows = list
        .all()
        .map(({ owner, body }) => ({ ...JSON.parse(body), owner }));
      const closed = new Set(
        rows.filter((e) => e.kind === "closed").map((e) => e.id),
      );
      const visible = rows.filter((e) => e.owner === user || closed.has(e.id));
      const groups = Object.groupBy(visible, (e) => e.id);
      // Reconstruct revisions from arrival order, evaluating each prefix by event time.
      const revisions = [];
      for (const [id, events] of Object.entries(groups)) {
        if (!/^(DEMO|PRACTICE)-/.test(id)) continue;
        let prior;
        for (let n = 1; n <= events.length; n++) {
          const rating = evaluate(events.slice(0, n));
          const serialized = JSON.stringify(rating);
          if (rating.first && serialized !== prior)
            revisions.push({ id, trigger: events[n - 1].key, ...rating });
          prior = serialized;
        }
      }
      const scores = Object.entries(groups)
        .filter(([, events]) =>
          events.some(
            (e) =>
              e.kind === "analysis" &&
              e.data.first &&
              e.data.round === "standard",
          ),
        )
        .filter(([id]) => /^(DEMO|PRACTICE)-/.test(id))
        .map(([id, events]) => ({ id, ...evaluate(events) }));
      send(200, {
        events: visible,
        scores,
        revisions,
        metrics: metrics(scores),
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
