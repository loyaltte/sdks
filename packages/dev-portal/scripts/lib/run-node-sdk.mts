// Runs the Node server SDK samples (samples/server-sdk/node) against the SDK source and the mock server. Started by
// check-samples.mjs; one command per stdin line, one answer per line, like the other languages' _harness files.
//   signin<TAB>secret<TAB>customer|-<TAB>installId
//   webhook<TAB>secret<TAB>b64(header)<TAB>b64(body)
//   bill<TAB>mockBase<TAB>secretKey<TAB>orderId
//   lookup<TAB>mockBase<TAB>secretKey<TAB>phone
import { createInterface } from "node:readline";

import { routes } from "./fake-express.mjs";

const mockBase = process.argv[2]!;
// the samples name production: send it to the mock (the SDK uses the global fetch)
const realFetch = globalThis.fetch;
globalThis.fetch = ((url: string, init?: RequestInit) =>
  realFetch(String(url).replace("https://api.loyaltte.com", mockBase), init)) as typeof fetch;

await import("../../samples/server-sdk/node/sign-in.ts");
await import("../../samples/server-sdk/node/webhook.ts");
const { recordBill } = await import("../../samples/server-sdk/node/bill.ts");
const { pointsFor } = await import("../../samples/server-sdk/node/lookup.ts");

function call(path: string, req: Record<string, unknown>) {
  const handlers = routes.get(path)!;
  const out = { status: 200, headers: {} as Record<string, string>, json: undefined as any };
  const res = {
    sendStatus(code: number) { out.status = code; return res; },
    set(name: string, value: string) { out.headers[name] = value; return res; },
    json(body: unknown) { out.json = body; return res; },
  };
  handlers[handlers.length - 1]!(req, res);
  return out;
}

for await (const line of createInterface({ input: process.stdin })) {
  const p = line.split("\t");
  if (p[0] === "signin") {
    process.env.LOYALTTE_IDENTIFY_SECRET = p[1];
    const r = call("/loyaltte/sign-in", { session: p[2] === "-" ? {} : { customerId: p[2] }, body: { installId: p[3] } });
    console.log(r.status === 200 ? `200 ${r.json.timestamp} ${r.json.signature} ${r.headers["Cache-Control"]}` : r.status);
  } else if (p[0] === "webhook") {
    process.env.LOYALTTE_WEBHOOK_SECRET = p[1];
    const header = Buffer.from(p[2]!, "base64").toString("utf8");
    const r = call("/loyaltte/webhooks", { body: Buffer.from(p[3]!, "base64"), get: () => header || undefined });
    console.log(r.status);
  } else if (p[0] === "bill") {
    process.env.LOYALTTE_SECRET_KEY = p[2];
    const order = { id: p[3]!, number: `BLR-${p[3]}`, total: "4200.00", phone: "9876500001" };
    const first = await recordBill(order);
    const second = await recordBill(order);
    console.log(`${first.replayed},${second.replayed}`);
  } else if (p[0] === "lookup") {
    const r = await pointsFor(p[3]!);
    console.log(r === null ? "none" : r.balance);
  }
}
