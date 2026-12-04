#!/usr/bin/env node
// The example's stand-in for YOUR brand server. It is the only place that knows the identify secret:
//   POST /sign  { customerId, installId }  ->  { customerId, timestamp, signature }
// signed as HMAC-SHA256(secret, "<customerId>:<timestamp>:<installId>"), exactly what a real brand server does. The app
// only ever receives the signature. The secret comes from LOYALTTE_IDENTIFY_SECRET, or defaults to the contract mock's
// (a made-up value that works only against `packages/sdk-spec/mock/server.mjs`).
//
// It also carries a tiny "demo control" queue, used by scripts/drive.mjs to press the example's buttons from outside
// (so the same run works on the Android emulator and the iOS simulator):
//   POST /demo/command {name, args?, platform}   enqueue for "android" or "ios" (two apps may poll at once)
//   GET  /demo/next?platform=ios                  the app takes its next command
//   POST /demo/result                             the app reports      GET /demo/results?platform=ios   what it reported so far
import { createHmac } from "node:crypto";
import { createServer } from "node:http";

import { FIXTURES } from "../../../sdk-spec/mock/server.mjs";

const flag = process.argv.indexOf("--port");
const port = Number((flag >= 0 && process.argv[flag + 1]) || process.env.PORT || 4741);
const secret = process.env.LOYALTTE_IDENTIFY_SECRET || FIXTURES.identifySecret;

const queue = [];
const results = [];

function sign(customerId, installId) {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", secret).update(`${customerId}:${timestamp}:${installId}`, "utf8").digest("hex");
  return { customerId, timestamp, signature };
}

const readJson = (req) =>
  new Promise((resolve) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        resolve({});
      }
    });
  });

createServer(async (req, res) => {
  const send = (status, obj) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  const [url, query = ""] = (req.url ?? "").split("?");
  const platform = new URLSearchParams(query).get("platform");
  if (req.method === "POST" && url === "/sign") {
    const { customerId, installId } = await readJson(req);
    if (typeof customerId !== "string" || !/^inst_[A-Za-z0-9_-]{6,}$/.test(String(installId))) return send(400, { error: "customerId and installId are required" });
    // a real brand server signs only the customer who is signed in to ITS app; the example has one: the mock's member
    return send(200, sign(customerId, installId));
  }
  if (req.method === "POST" && url === "/demo/command") return queue.push(await readJson(req)), send(200, { queued: queue.length });
  if (req.method === "GET" && url === "/demo/next") {
    const i = queue.findIndex((c) => !c.platform || c.platform === platform);
    return send(200, i >= 0 ? queue.splice(i, 1)[0] : {});
  }
  if (req.method === "POST" && url === "/demo/result") return results.push(await readJson(req)), send(200, {});
  if (req.method === "GET" && url === "/demo/results") return send(200, platform ? results.filter((r) => r.platform === platform) : results);
  if (req.method === "POST" && url === "/demo/reset") return (queue.length = 0), (results.length = 0), send(200, {});
  send(404, { error: "not found" });
}).listen(port, "127.0.0.1", () => console.log(`example brand server on :${port} (signs identify; never ships in the app)`));
