import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const SPEC = join(ROOT, "..", "sdk-spec");
export const contractRule = (name) =>
  JSON.parse(readFileSync(join(SPEC, "contract", "rules", `${name}.json`), "utf8"));

/** A fetch that answers from a list: a Response (or JSON body + status), or an Error to throw. */
export function fakeFetch(...answers) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, ...init, headers: { ...init.headers } });
    const next = answers.length > 1 ? answers.shift() : answers[0];
    if (next instanceof Error) throw next;
    return next instanceof Response ? next : reply(next);
  };
  fetch.calls = calls;
  return fetch;
}

export function reply({ status = 200, body = {}, headers = {} } = {}) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/** An error the way undici reports a failed connection: TypeError("fetch failed") with a cause code. */
export function networkError(code) {
  return Object.assign(new TypeError("fetch failed"), {
    cause: Object.assign(new Error(code), { code }),
  });
}
