#!/usr/bin/env node
// Runs the shared SDK scenarios (packages/sdk-spec/contract/scenarios) against the BUILT loyaltte.js in a real
// headless browser (Playwright, Chromium) and the spec's mock server, then the web-specific checks (identify
// rules, Do Not Track, storage tampering, legacy key, page hide, offline).
//
//   pnpm -C packages/sdk-web test
//
// Scenarios that need a mobile feature (the inbox, push tokens) are skipped for web and listed as such.
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createMock, FIXTURES } from "../../sdk-spec/mock/server.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const { chromium } = createRequire(join(ROOT, "apps", "web", "package.json"))("playwright");
const SCRIPT = readFileSync(join(ROOT, "apps", "web", "public", "loyaltte.js"), "utf8");
const VERSION = /VERSION = "([0-9.]+)"/.exec(readFileSync(join(HERE, "..", "src", "loyaltte.js"), "utf8"))[1];
const SCENARIOS = join(ROOT, "packages", "sdk-spec", "contract", "scenarios");
const MOCK_PORT = Number(process.env.MOCK_PORT ?? 4013);
const PAGE_PORT = Number(process.env.PAGE_PORT ?? 4113);
const API = `http://127.0.0.1:${MOCK_PORT}/api/v1`;
const MOCK = `http://127.0.0.1:${MOCK_PORT}`;
const PAGE = `http://127.0.0.1:${PAGE_PORT}`;

const TMP = mkdtempSync(join(tmpdir(), "loyaltte-sdk-web-"));
const failures = [];
let passed = 0;
const skipped = [];
function check(name, condition, detail) {
  if (condition) passed += 1;
  else failures.push(`${name}${detail === undefined ? "" : `: ${JSON.stringify(detail)}`}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hmac = (text) => createHmac("sha256", FIXTURES.identifySecret).update(text).digest("hex");

const mock = createMock();
await mock.listen(MOCK_PORT);
const control = (path, body) =>
  fetch(`${MOCK}/__mock/${path}`, {
    method: body === undefined && path !== "reset" ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then((r) => r.json());

// A tiny site: / (the page with the tracker), /loyaltte.js, /other (a second page for navigation tests).
let pageAttrs = "";
const pageHtml = (attributes) =>
  `<!doctype html><title>Teak sofa</title><body>page<script async src="${PAGE}/loyaltte.js" ${attributes}></script>`;
const site = createServer((req, res) => {
  if (req.url.startsWith("/loyaltte.js")) {
    res.writeHead(200, { "content-type": "text/javascript" });
    return res.end(SCRIPT);
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(pageHtml(pageAttrs));
});
await new Promise((r) => site.listen(PAGE_PORT, "127.0.0.1", r));
const attrs = (extra = "") =>
  `data-key="${FIXTURES.publishableKey}" data-endpoint="${API}" data-auto-page="false" ${extra}`;

const browser = await chromium.launch();

async function open({ attributes = attrs(), clock = true, init, routed = false } = {}) {
  const context = await browser.newContext();
  const logs = [];
  const page = await context.newPage();
  page.on("console", (m) => logs.push({ type: m.type(), text: m.text() }));
  await page.addInitScript(() => {
    window.__inflight = 0;
    const f = window.fetch;
    window.fetch = (...a) => {
      window.__inflight += 1;
      return f(...a).finally(() => (window.__inflight -= 1));
    };
  });
  if (init) await page.addInitScript(init);
  if (clock) await page.clock.install();
  pageAttrs = attributes;
  if (process.env.VERBOSE) page.on("requestfailed", (r) => console.log("  failed", r.url(), r.failure()?.errorText));
  if (routed) {
    // a local file: it still loads while the browser is "offline" (a restart of the app with no network)
    writeFileSync(join(TMP, "loyaltte.js"), SCRIPT);
    writeFileSync(join(TMP, "page.html"), pageHtml(attributes).replace(`${PAGE}/loyaltte.js`, "loyaltte.js"));
    await page.goto(`file://${join(TMP, "page.html")}`);
  } else await page.goto(`${PAGE}/?${attributes.includes("lyt_") ? "legacy=1" : "v=2"}`);
  await page.waitForFunction(() => window.loyaltte && window.loyaltte.enabled !== undefined);
  return { context, page, logs };
}
async function settle(page) {
  for (let calm = 0; calm < 3; ) {
    await sleep(60);
    calm = (await page.evaluate(() => window.__inflight)) === 0 ? calm + 1 : 0;
  }
}
const requests = () => control("requests");
const ops = async (op) => (await requests()).filter((r) => r.operationId === op);

// ---------------------------------------------------------------------------------------------
// 1. The shared scenarios
// ---------------------------------------------------------------------------------------------
async function runScenario(file) {
  const s = JSON.parse(readFileSync(join(SCENARIOS, file), "utf8"));
  const verbs = s.steps.map((step) => Object.keys(step)[0]);
  if (verbs.includes("call")) {
    skipped.push(`${s.name} (needs the mobile inbox, not part of the web SDK)`);
    return;
  }
  if (process.env.VERBOSE) console.log("scenario", s.name);
  const initStep = s.steps[0].init;
  await control("reset");
  const config = { ...(initStep.config ?? {}) };
  if (config.minVersions) config.minVersions = { web: "99.0.0" }; // "below the oldest supported", for web
  if (Object.keys(config).length) await control("config", config);

  const { context, page } = await open({ routed: verbs.includes("network") });
  await page.waitForFunction(() => window.loyaltte.enabled);
  while ((await ops("getConfig")).length === 0) await sleep(30); // config first, like a real start
  await settle(page);
  let before = null;
  const log = [];

  for (const step of s.steps.slice(1)) {
    const verb = Object.keys(step)[0];
    const arg = step[verb];
    if (verb === "network") {
      await context.setOffline(arg.state === "offline");
    } else if (verb === "track") {
      await page.evaluate(
        ([name, count]) => {
          for (let i = 0; i < count; i++) window.loyaltte.track(name, { n: i });
        },
        [arg.name, arg.count ?? 1],
      );
    } else if (verb === "flush") await page.evaluate(() => window.loyaltte.flush());
    else if (verb === "restart_app") await page.reload();
    else if (verb === "advance_time") await page.clock.fastForward(arg.seconds * 1000);
    else if (verb === "background")
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
      });
    else if (verb === "register_push") log.push("register_push is not part of the web SDK: no-op");
    else if (verb === "mock") await control(arg.path, arg.body);
    else if (verb === "identify") {
      before = await page.evaluate(() => window.loyaltte.installId());
      const ts = Math.floor(Date.now() / 1000);
      const sig =
        arg.bind === "install"
          ? hmac(`${arg.customer}:${ts}:${before}`)
          : hmac(`${arg.customer}:${ts}`);
      await page.evaluate(
        (who) => window.loyaltte.identify(who),
        { customerId: arg.customer, timestamp: ts, signature: sig, bind: arg.bind === "install" ? "install" : "none" },
      );
    } else if (verb === "sign_out") await page.evaluate(() => window.loyaltte.signOut());
    else {
      failures.push(`${s.name}: no handler for ${verb}`);
      await context.close();
      return;
    }
    await settle(page);
  }

  // The client's own state: wait for the queue to drain (retries run on real time too).
  const wantQueue = s.expect.sdk?.queue_length;
  if (wantQueue !== undefined)
    for (let i = 0; i < 100 && (await page.evaluate(() => window.loyaltte.pending())) !== wantQueue; i++) {
      await page.clock.fastForward(3000);
      await sleep(100);
    }
  await settle(page);

  const state = await control("state");
  const all = await requests();
  const m = s.expect.mock ?? {};
  const name = s.name;
  if (m.events) {
    if (m.events.count !== undefined) check(`${name}: events stored`, state.events.length === m.events.count, state.events.length);
    if (m.events.ids_unique) check(`${name}: ids unique`, new Set(state.events.map((e) => e.id)).size === state.events.length);
  }
  for (const [op, want] of Object.entries(m.requests ?? {})) {
    const got = all.filter((r) => r.operationId === op);
    if (want.count !== undefined) check(`${name}: ${op} requests`, got.length === want.count, got.length);
    if (want.batch_sizes) check(`${name}: ${op} batch sizes`, JSON.stringify(got.map((r) => r.body.events.length)) === JSON.stringify(want.batch_sizes), got.map((r) => r.body.events.length));
  }
  if (m.request_headers) {
    const sdkOk = all.length > 0 && all.every((r) => r.sdk === `web/${VERSION}`);
    const keyOk = all.length > 0 && all.every((r) => r.key === m.request_headers.key);
    check(`${name}: X-Loyaltte-SDK on every request (web/${VERSION})`, sdkOk, all.map((r) => r.sdk));
    check(`${name}: X-Loyaltte-Key on every request`, keyOk, all.map((r) => r.key));
  }
  const sdk = s.expect.sdk ?? {};
  if (sdk.queue_length !== undefined) check(`${name}: queue length`, (await page.evaluate(() => window.loyaltte.pending())) === sdk.queue_length);
  if (sdk.waits_ms) {
    const waits = await page.evaluate(() => window.loyaltte._waits);
    check(`${name}: backoff waits`, sdk.waits_ms.every((w, i) => waits[i] >= w.min && waits[i] <= w.max) && waits.length >= sdk.waits_ms.length, waits);
  }
  if (sdk.dropped_oldest !== undefined) check(`${name}: oldest dropped`, (await page.evaluate(() => window.loyaltte.dropped)) === sdk.dropped_oldest);
  if (sdk.supported === false) {
    const info = await page.evaluate(() => [window.loyaltte.supported, window.loyaltte.minSupportedVersion]);
    check(`${name}: told it is unsupported`, info[0] === false && info[1] === "99.0.0", info);
  }
  if (sdk.session === "absent") {
    const now = await page.evaluate(() => window.loyaltte.installId());
    check(`${name}: signed out, the next visitor is a new one`, before && now !== before, [before, now]);
  }
  await context.close();
}

for (const file of readdirSync(SCENARIOS).filter((f) => f.endsWith(".json")).sort()) await runScenario(file);

// ---------------------------------------------------------------------------------------------
// 2. Web-specific behaviour
// ---------------------------------------------------------------------------------------------
async function fresh(extra) {
  await control("reset");
  await control("config", { batchSize: 20, flushIntervalSeconds: 30, minVersions: {}, events: true });
  return open(extra);
}
const flushAndWait = async (page) => {
  await page.evaluate(() => window.loyaltte.flush());
  await settle(page);
};

{ // the four web events keep today's meaning, through the SDK surface
  const { context, page } = await fresh({ attributes: attrs() });
  await page.evaluate(() => {
    history.pushState({}, "", "/shoes?utm_source=mail&email=a@b.com&token=zzz#frag");
    loyaltte.pageViewed();
    loyaltte.productViewed({ id: "SOFA-3", name: "Teak sofa", category: "Living", price: "45999", currency: "INR" });
    loyaltte.cartUpdated({ value: 45999, currency: "INR", items: [{ id: "SOFA-3", name: "Teak sofa", price: 45999, quantity: 2 }] });
    loyaltte.checkoutStarted({ value: 45999, items: [{ id: "SOFA-3", quantity: 1 }] });
    loyaltte.track("wishlist_added", { product_id: "SKU-1", nested: { a: 1 }, list: [1], ok: true, n: 3 });
  });
  await flushAndWait(page);
  const events = (await control("state")).events;
  const types = events.map((e) => e.type);
  check("web events: types", JSON.stringify(types) === JSON.stringify(["page_viewed", "product_viewed", "cart_updated", "checkout_started", "wishlist_added"]), types);
  const pv = events[0].properties;
  check("web events: address has no query except utm_*, no fragment", pv.url === `${PAGE}/shoes?utm_source=mail`, pv.url);
  check("web events: product price is a number", events[1].properties.price === 45999 && events[1].properties.product_id === "SOFA-3", events[1].properties);
  check("web events: cart items and count", events[2].properties.item_count === 2 && events[2].properties.items.length === 1 && events[2].properties.cart_value === 45999, events[2].properties);
  check("web events: custom props are flat", JSON.stringify(events[4].properties) === JSON.stringify({ product_id: "SKU-1", ok: true, n: 3 }), events[4].properties);
  const reqs = await ops("trackEvents");
  check("web events: install_id is the anonymous id", reqs.every((r) => /^v_/.test(r.body.install_id)) && reqs[0].body.install_id === (await page.evaluate(() => loyaltte.anonymousId())));
  check("web events: no customer, no key in the body", reqs.every((r) => r.body.events.every((e) => !("customer" in e)) && !("app_key" in r.body)));
  await context.close();
}

{ // reserved names are not sent
  const { context, page, logs } = await fresh();
  await page.evaluate(() => {
    loyaltte.track("web.page_viewed");
    loyaltte.track("push_opened");
    loyaltte.track("App_Signed_In");
  });
  check("reserved names: nothing queued", (await page.evaluate(() => loyaltte.pending())) === 0);
  check("reserved names: a warning says why", logs.some((l) => /writes itself/.test(l.text)));
  await context.close();
}

{ // identify: phone/email from the browser is gone; verified identify works; the signature is bound to the install
  const { context, page, logs } = await fresh();
  const r1 = await page.evaluate(() => loyaltte.identify({ phone: "9876500001" }));
  check("identify: phone is refused locally", r1.ok === false && r1.status === "unsigned");
  check("identify: no request was made", (await ops("identify")).length === 0);
  check("identify: a console warning names the fix and links the docs", logs.some((l) => l.type === "warning" && /no longer sent from the browser/.test(l.text) && /help\/website-tracking/.test(l.text)), logs);
  const install = await page.evaluate(() => loyaltte.installId());
  const ts = Math.floor(Date.now() / 1000);
  const ok = await page.evaluate((who) => loyaltte.identify(who), { customerId: "9876500001", timestamp: ts, signature: hmac(`9876500001:${ts}:${install}`) });
  check("identify: a signature for this install signs in", ok.ok === true && ok.status === "signed_in" && ok.firstName === "Asha", ok);
  check("identify: bound to the install", (await ops("identify"))[0].body.bind === "install" && (await ops("identify"))[0].body.install_id === install);
  const stolen = await page.evaluate((who) => loyaltte.identify(who), { customerId: "9876500001", timestamp: ts, signature: hmac(`9876500001:${ts}:inst_someoneelse`) });
  check("identify: a signature made for another install is refused", stolen.ok === false && stolen.code === 403, stolen);
  const notMember = await page.evaluate((who) => loyaltte.identify(who), { customerId: "0000000000", timestamp: ts, signature: hmac(`0000000000:${ts}:${install}`) });
  check("identify: not a member is reported", notMember.status === "not_member", notMember);
  await context.close();
}

{ // Do Not Track: nothing sent, nothing stored
  const { context, page } = await fresh({ init: () => Object.defineProperty(navigator, "doNotTrack", { value: "1" }) });
  await page.evaluate(() => { loyaltte.track("x_event"); loyaltte.pageViewed(); loyaltte.identify({ customerId: "a", timestamp: 1, signature: "b" }); });
  await page.waitForTimeout(300);
  check("do not track: no requests at all", (await requests()).length === 0);
  check("do not track: nothing stored", (await page.evaluate(() => localStorage.length)) === 0);
  check("do not track: no id exposed", (await page.evaluate(() => loyaltte.anonymousId())) === null);
  await context.close();
}

{ // storage tampering: garbage and hostile entries never crash or reach the server
  const { context, page } = await fresh({
    init: () => {
      localStorage.setItem("loyaltte_aid", "../../etc/passwd<script>");
      localStorage.setItem("loyaltte_q", JSON.stringify([
        { i: "v_validinstall01", id: "ok-1", t: "page_viewed", o: new Date().toISOString(), p: { url: "https://x.test/", evil: { a: 1 }, "__proto__": { polluted: true }, big: "y".repeat(5000) } },
        { i: "bad id!", id: "bad-1", t: "x", o: new Date().toISOString(), p: {} },
        { i: "v_validinstall01", id: "old-1", t: "x", o: new Date(Date.now() - 9 * 86400000).toISOString(), p: {} },
        { i: "v_validinstall01", id: 5, t: "x", o: "now", p: {} },
        "not an object", null,
      ]));
    },
  });
  await flushAndWait(page);
  const events = (await control("state")).events;
  check("tampering: an invalid anonymous id is replaced", /^v_[0-9a-f-]{36}$/.test(await page.evaluate(() => loyaltte.anonymousId())));
  check("tampering: only the one valid, fresh event is sent, with nested and oversized values removed", events.length === 1 && events[0].id === "ok-1" && JSON.stringify(events[0].properties) === JSON.stringify({ url: "https://x.test/" }), events);
  check("tampering: Object.prototype is untouched", ({}).polluted === undefined && (await page.evaluate(() => ({}).polluted)) === undefined);
  await context.close();
  const damaged = await open({ init: () => localStorage.setItem("loyaltte_q", "{not json") });
  check("tampering: a damaged queue is ignored", (await damaged.page.evaluate(() => loyaltte.pending())) === 0);
  await damaged.context.close();
}

{ // the page hides: what is waiting goes out at once, with the headers
  const { context, page } = await fresh();
  await page.evaluate(() => { loyaltte.track("a_event"); loyaltte.track("b_event"); });
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await settle(page);
  const sent = await ops("trackEvents");
  check("page hide: one batch of both events, with the SDK header", sent.length === 1 && sent[0].body.events.length === 2 && sent[0].sdk === `web/${VERSION}`, sent.map((r) => r.body.events?.length));
  await context.close();
}

{ // offline: nothing is requested; back online the queue is sent
  const { context, page } = await fresh({ clock: false });
  await context.setOffline(true);
  await page.evaluate(() => { loyaltte.track("offline_one"); loyaltte.flush(); });
  await page.waitForTimeout(300);
  const during = (await ops("trackEvents")).length;
  await context.setOffline(false);
  for (let i = 0; i < 40 && (await page.evaluate(() => loyaltte.pending())) > 0; i++) await sleep(100);
  check("offline: no request while offline", during === 0, during);
  check("offline: delivered on reconnect, exactly once", (await control("state")).events.length === 1 && (await ops("trackEvents")).length === 1);
  await context.close();
}

{ // two tabs share one visitor and one queue
  const { context, page } = await fresh({ clock: false });
  const id = await page.evaluate(() => loyaltte.anonymousId());
  const tab = await context.newPage();
  await tab.goto(`${PAGE}/?v=2b`);
  await tab.waitForFunction(() => window.loyaltte && window.loyaltte.enabled);
  check("tabs: same visitor id", (await tab.evaluate(() => loyaltte.anonymousId())) === id);
  await context.close();
}

{ // an inactive key: one clear warning, nothing queued after it
  await control("reset");
  const { context, page, logs } = await open({ attributes: `data-key="lak_not_a_real_key_0000" data-endpoint="${API}" data-auto-page="false"`, clock: false });
  await sleep(500);
  await page.evaluate(() => loyaltte.track("x_event"));
  check("dead key: a warning says the key isn't active", logs.some((l) => /isn't active/.test(l.text)));
  check("dead key: nothing is queued", (await page.evaluate(() => loyaltte.pending())) === 0);
  await context.close();
}

{ // the previous snippet (a website key)
  // (the previous snippet, a website key, keeps working through the previous API and says how to move)
  await control("reset");
  const bodies = [];
  const { context, page, logs } = await open({ attributes: `data-key="lyt_live_website_key_0000" data-endpoint="${API}" data-auto-page="false"`, clock: false, init: undefined });
  await context.route("**/pos/v1/**", async (route) => {
    bodies.push({ path: new URL(route.request().url()).pathname, body: JSON.parse(route.request().postData() ?? "{}") });
    await route.fulfill({ status: 200, body: "{}", headers: { "access-control-allow-origin": "*" } });
  });
  await page.evaluate(() => { loyaltte.pageViewed(); loyaltte.cartUpdated({ value: 10, items: [{ id: "a" }] }); loyaltte.track("wish", { a: 1 }); loyaltte.identify({ phone: "9876543210" }); });
  await page.evaluate(() => loyaltte.flush());
  await sleep(500);
  const ev = bodies.find((b) => b.path.endsWith("/pos/v1/events"));
  check("legacy key: events go to /pos/v1/events with web.* types and the key in the body", ev && ev.body.key === "lyt_live_website_key_0000" && ev.body.events.map((e) => e.type).join() === "web.page_viewed,web.cart_updated,wish" && ev.body.events.every((e) => e.anonymous_id), bodies);
  const idn = bodies.find((b) => b.path.endsWith("/pos/v1/identify"));
  check("legacy key: identify({phone}) still sent, with a warning that names the fix", idn && idn.body.phone === "9876543210" && logs.some((l) => /being retired/.test(l.text) && /help\/website-tracking/.test(l.text)), { idn, logs });
  check("legacy key: no SDK-surface call", (await requests()).length === 0);
  await context.close();
}

await browser.close();
site.close();
await mock.close();

console.log(`web SDK contract: ${passed} checks passed, ${failures.length} failed, ${skipped.length} scenario(s) skipped for web.`);
for (const s of skipped) console.log(`  skipped: ${s}`);
if (failures.length) {
  console.error(failures.map((f) => `FAIL ${f}`).join("\n"));
  process.exit(1);
}
