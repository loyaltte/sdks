// The Node SDK's end of the server contract (packages/sdk-spec/contract/README.md, "Server SDK harness"):
// one JSON command per line on stdin, one JSON answer per line on stdout. Driven by
//   node packages/sdk-spec/contract/server-run.mjs --harness "node packages/sdk-node/harness/harness.mjs"
import { createInterface } from "node:readline";
import { inspect } from "node:util";

import { Loyaltte, VERSION } from "../dist/esm/index.js";

let client = null;
const waits = [];
const seen = []; // everything the SDK can show: errors, logs
const logs = [];
for (const level of ["log", "info", "warn", "error", "debug"]) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    logs.push(args.map((a) => (typeof a === "string" ? a : inspect(a, { depth: 6 }))).join(" "));
    original(...args);
  };
}

const describe = (error) => ({
  type: error instanceof Error ? error.constructor.name : "Error",
  status: error.status ?? null,
  code: error.code ?? null,
  message: String(error.message),
  fields: error.fields ?? null,
  request_id: error.requestId ?? null,
  retry_after: error.retryAfter ?? null,
  idempotency_key: error.idempotencyKey ?? null,
});

const OPERATIONS = {
  checkKey: () => client.key.retrieve(),
  serverTrackEvents: ({ body }) => client.events.send(body.events),
  serverIdentify: ({ body }) => client.visitors.identify(body),
  lookupCustomer: ({ query }) => client.customers.lookup(query),
  getCustomer: ({ path }) => client.customers.retrieve(path.customer_id),
  getCustomerPoints: ({ path }) => client.customers.points(path.customer_id),
  previewBill: ({ body }) => client.bills.preview(body),
  recordBill: ({ body }, options) => client.bills.create(body, options),
  recordReturn: ({ body }, options) => client.returns.create(body, options),
};

async function handle(command) {
  switch (command.cmd) {
    case "init": {
      const options = { baseUrl: command.base_url };
      if (command.max_retries != null) options.maxRetries = command.max_retries;
      if (command.timeout_ms != null) options.timeoutMs = command.timeout_ms;
      if (command.fake_sleep)
        options.sleep = async (ms) => {
          waits.push(ms);
        };
      client = new Loyaltte(command.secret_key, options);
      return { sdk_header: `node/${VERSION}` };
    }
    case "call": {
      const run = OPERATIONS[command.operation];
      if (!run) throw new Error(`no such operation ${command.operation}`);
      const options =
        command.idempotency_key === undefined
          ? undefined
          : { idempotencyKey: command.idempotency_key };
      return run(command.input ?? {}, options);
    }
    case "waits":
      return waits;
    case "texts": {
      const texts = [...logs];
      if (client)
        texts.push(
          String(client),
          inspect(client, { depth: 6, showHidden: true }),
          JSON.stringify(client),
          `${client}`,
        );
      for (const error of seen)
        texts.push(
          String(error),
          inspect(error, { depth: 6, showHidden: true }),
          String(error.stack),
          JSON.stringify(error),
        );
      return texts;
    }
    default:
      throw new Error(`unknown command ${command.cmd}`);
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const command = JSON.parse(line);
  let reply;
  try {
    reply = { id: command.id, ok: true, result: await handle(command) };
  } catch (error) {
    seen.push(error);
    reply = { id: command.id, ok: false, error: describe(error) };
  }
  process.stdout.write(`${JSON.stringify(reply)}\n`);
}
