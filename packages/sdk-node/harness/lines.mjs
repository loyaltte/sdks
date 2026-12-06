// The check-samples.mjs protocol (packages/dev-portal/scripts/check-samples.mjs): one tab-separated case per
// line on stdin, one answer per line on stdout, so the Node SDK is held to the same identity vectors and
// webhook cases as every other language:
//   sign<TAB>secret<TAB>base64(customer_id)<TAB>timestamp<TAB>install_id|-          ->  the hex signature, or REFUSED
//   verify<TAB>secret<TAB>now<TAB>base64(header)<TAB>base64(raw body)               ->  true | false
import { createInterface } from "node:readline";

import { Loyaltte } from "../dist/esm/index.js";

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const [kind, secret, a, b, c] = line.split("\t");
  if (kind === "sign") {
    try {
      const signed = Loyaltte.signIdentity({
        secret,
        customerId: Buffer.from(a, "base64").toString("utf8"),
        installId: c === "-" ? undefined : c,
        timestamp: Number(b),
      });
      console.log(signed.signature);
    } catch (e) {
      if (e?.code !== "INVALID_ARGUMENT") throw e;
      console.log("REFUSED");
    }
  } else if (kind === "verify") {
    console.log(
      String(
        Loyaltte.webhooks.verify({
          secret,
          now: Number(a),
          header: Buffer.from(b, "base64").toString("utf8"),
          rawBody: Buffer.from(c, "base64"),
        }),
      ),
    );
  } else console.log("?");
}
