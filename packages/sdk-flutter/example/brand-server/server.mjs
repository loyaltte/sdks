#!/usr/bin/env node
// A stand-in for YOUR server, for the example app only. It is the one place the identify secret lives: the app never
// sees it. The app asks "sign my customer in" with its install id, this signs `customerId:timestamp:installId`
// (HMAC-SHA256, hex) and answers { customerId, timestamp, signature }.
//
//   node example/brand-server/server.mjs --port 4721
//
// By default it uses the contract mock's published fixture secret and customer. To point the example at a real account
// set LOYALTTE_IDENTIFY_SECRET and CUSTOMER_ID in the environment (never in a file that is committed).
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const { FIXTURES } = await import(join(HERE, "..", "..", "..", "sdk-spec", "mock", "server.mjs"));
const secret = process.env.LOYALTTE_IDENTIFY_SECRET || FIXTURES.identifySecret;
const customerId = process.env.CUSTOMER_ID || FIXTURES.customerPhone;
const port = Number(process.argv[process.argv.indexOf("--port") + 1]) || 4721;

createServer((req, res) => {
  const send = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  if (req.method !== "POST" || req.url !== "/loyaltte/sign-in") return send(404, { error: "not found" });
  let raw = "";
  req.on("data", (d) => (raw += d));
  req.on("end", () => {
    let installId;
    try { installId = JSON.parse(raw).installId; } catch { /* below */ }
    if (typeof installId !== "string" || !/^[A-Za-z0-9_-]{6,128}$/.test(installId)) return send(400, { error: "installId" });
    // A real server first checks WHO is logged in and signs only that customer's id.
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", secret).update(`${customerId}:${timestamp}:${installId}`).digest("hex");
    send(200, { customerId, timestamp, signature });
  });
}).listen(port, "127.0.0.1", () => console.log(`brand server on http://127.0.0.1:${port}`));
