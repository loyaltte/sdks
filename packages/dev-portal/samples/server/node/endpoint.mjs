import { createServer } from "node:http";
import { signLoyaltteIdentity } from "./sign.mjs";

// region endpoint
/**
 * POST /loyaltte/sign-in  { "installId": "inst_…" }  ->  { customerId, timestamp, signature }
 * `customerOf(req)` is YOUR session check: it returns the id of the customer logged in to your app, or null.
 */
export function createSignInServer({ identifySecret, customerOf }) {
  return createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/loyaltte/sign-in") {
      res.writeHead(404).end();
      return;
    }
    const customerId = customerOf(req); // never trust a customer id sent by the app
    if (!customerId) {
      res.writeHead(401).end();
      return;
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    const { installId } = JSON.parse(body || "{}");
    if (typeof installId !== "string" || !/^[A-Za-z0-9._:-]{8,128}$/.test(installId)) {
      res.writeHead(400).end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(signLoyaltteIdentity(identifySecret, customerId, installId)));
  });
}
// endregion
