/*! Loyaltte web SDK 2.0.0 (D-324). No dependencies. Guide: /help/website-tracking
 *
 * <script async src="https://<panel>/loyaltte.js" data-key="lak_…" data-endpoint="https://<api>/api/v1"></script>
 *
 * Talks to the SDK API (<api>/sdk/*) with a publishable key, like the Android and iOS SDKs:
 *   - page, product, cart and checkout events (and loyaltte.track(name, props)) are batched, kept in
 *     localStorage while offline, retried with backoff and sent once (every event has an id);
 *   - loyaltte.identify({ customerId, timestamp, signature }) signs a customer in with a signature your
 *     SERVER made with the identify secret. Phone and email are never sent from the browser;
 *   - Do Not Track and Global Privacy Control switch everything off (nothing is sent or stored).
 *
 * An older snippet with a website key (lyt_…) keeps working through the previous API until it is moved.
 */
(function (w, d) {
  "use strict";

  const VERSION = "2.0.0";
  const METHODS = [
    "identify",
    "signOut",
    "pageViewed",
    "productViewed",
    "cartUpdated",
    "checkoutStarted",
    "track",
    "flush",
  ];
  const WEB = ["page_viewed", "product_viewed", "cart_updated", "checkout_started"];
  const RESERVED = /^(web\.|push_|app_signed_in$|app_uninstalled$)/i;
  const INSTALL = /^[A-Za-z0-9._:-]{8,128}$/;
  const K_ID = "loyaltte_aid";
  const K_QUEUE = "loyaltte_q";
  const K_CONFIG = "loyaltte_cfg";
  const MAX_BODY = 60000; // the API takes 64 KB; leave room for the envelope
  const MAX_PROPS = 3900; // the API takes 4 KB of properties per event

  const previous = w.loyaltte;
  const waiting = previous && previous.q && previous.q.slice ? previous.q.slice() : [];
  const script = d.currentScript || d.querySelector("script[data-key][src*='loyaltte.js']");
  const attr = (name) => (script ? script.getAttribute(name) || "" : "");
  const key = attr("data-key").trim();
  const endpoint = attr("data-endpoint").trim().replace(/\/+$/, "");
  const modern = key.indexOf("lak_") === 0;
  const legacy = key.indexOf("lyt_") === 0;
  const nav = w.navigator || {};
  const optedOut =
    nav.doNotTrack === "1" ||
    nav.doNotTrack === "yes" ||
    w.doNotTrack === "1" ||
    nav.msDoNotTrack === "1" ||
    nav.globalPrivacyControl === true;
  const api = { version: VERSION, enabled: false, supported: null, minSupportedVersion: null, dropped: 0 };

  let docs = "https://app.loyaltte.com/help/website-tracking#verified-identify";
  try {
    docs = new URL("/help/website-tracking#verified-identify", script.src).href;
  } catch {
    /* keep the default */
  }
  const warned = {};
  function warn(message, once) {
    if (once) {
      if (warned[once]) return;
      warned[once] = 1;
    }
    try {
      w.console.warn("[Loyaltte] " + message + " See " + docs);
    } catch {
      /* never break the page */
    }
  }

  // The rewards widget and on-site messages still use the website key (lyt_…) and the page's allowed
  // addresses: with a publishable key in data-key, pass the website key in data-widget-key.
  const siteKey = legacy ? key : attr("data-widget-key").trim();
  function load(flag, file, marker, extra) {
    if (!script || attr(flag) !== "true" || !siteKey || !endpoint || d.querySelector("script[" + marker + "]"))
      return;
    try {
      const el = d.createElement("script");
      el.async = true;
      el.src = new URL(file, script.src).href;
      el.setAttribute("data-key", siteKey);
      el.setAttribute("data-endpoint", endpoint);
      if (extra && attr("data-consent")) el.setAttribute("data-consent", attr("data-consent"));
      el.setAttribute(marker, "");
      (d.head || d.documentElement).appendChild(el);
    } catch {
      /* never break the page */
    }
  }
  load("data-widget", "loyaltte-widget.js", "data-loyaltte-widget", false); // a feature the shopper sees: loads under Do Not Track too
  if (!optedOut) load("data-onsite", "loyaltte-onsite.js", "data-loyaltte-onsite", true);
  if (
    (attr("data-widget") === "true" || attr("data-onsite") === "true") &&
    modern &&
    !siteKey
  )
    warn("The widget and on-site messages need your website key too: add data-widget-key=\"lyt_…\".", "wk");

  if (!(modern || legacy) || !endpoint || optedOut || typeof w.fetch !== "function") {
    for (const name of METHODS) api[name] = () => undefined;
    api.pending = () => 0;
    api.anonymousId = api.installId = () => null;
    w.loyaltte = api;
    if (key && !(modern || legacy)) warn("data-key must be a publishable key (lak_…).", "k");
    return;
  }

  // ---- storage: first-party localStorage; blocked storage keeps this page view only ----
  const memory = {};
  function store(name, value) {
    try {
      if (value === undefined) return w.localStorage.getItem(name);
      if (value === null) w.localStorage.removeItem(name);
      else w.localStorage.setItem(name, value);
    } catch {
      if (value === undefined) return name in memory ? memory[name] : null;
      memory[name] = value;
    }
    return undefined;
  }
  function random() {
    const c = w.crypto;
    if (c && c.randomUUID) return c.randomUUID();
    const bytes = new Uint8Array(16);
    if (c && c.getRandomValues) c.getRandomValues(bytes);
    else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    return Array.prototype.map.call(bytes, (b) => (b + 256).toString(16).slice(1)).join("");
  }
  function newVisitor() {
    const id = "v_" + random();
    store(K_ID, id);
    return id;
  }
  let visitor = store(K_ID);
  if (!INSTALL.test(visitor || "")) visitor = newVisitor();

  // ---- what the server says (GET /sdk/config), with safe numbers until it answers ----
  const cfg = {
    batch: 20,
    every: 30,
    maxQueue: 1000,
    ageDays: 7,
    base: 1000,
    mult: 2,
    cap: 60000,
    tries: 8,
    statuses: [408, 425, 429, 500, 502, 503, 504],
    on: true,
  };
  const pick = (v, lo, hi, fallback) => (typeof v === "number" && v >= lo && v <= hi ? v : fallback);
  function applyConfig(c) {
    if (!c || typeof c !== "object") return;
    const e = c.events || {};
    const r = c.retry || {};
    cfg.batch = Math.min(pick(e.batch_size, 1, 100, cfg.batch), pick(e.max_batch_size, 1, 100, 100));
    cfg.every = pick(e.flush_interval_seconds, 1, 3600, cfg.every);
    cfg.maxQueue = pick(e.max_queue_size, 10, 5000, cfg.maxQueue);
    cfg.ageDays = pick(e.max_event_age_days, 1, 7, cfg.ageDays);
    cfg.base = pick(r.base_ms, 1, 60000, cfg.base);
    cfg.mult = pick(r.multiplier, 1, 10, cfg.mult);
    cfg.cap = pick(r.max_ms, 1, 3600000, cfg.cap);
    cfg.tries = pick(r.max_attempts, 1, 20, cfg.tries);
    if (Array.isArray(r.retry_statuses))
      cfg.statuses = r.retry_statuses.filter((s) => Number.isInteger(s) && s >= 400 && s < 600);
    cfg.on = !(c.features && c.features.events === false);
    const s = c.sdk || {};
    api.supported = typeof s.supported === "boolean" ? s.supported : null;
    api.minSupportedVersion = typeof s.min_supported_version === "string" ? s.min_supported_version : null;
    if (api.supported === false)
      warn("This tracker (web/" + VERSION + ") is older than the oldest Loyaltte supports (" + api.minSupportedVersion + "). Reload loyaltte.js from your Loyaltte address.", "old");
  }

  // ---- requests ----
  const headers = () => ({
    "Content-Type": "application/json",
    "X-Loyaltte-Key": key,
    "X-Loyaltte-SDK": "web/" + VERSION,
  });
  async function call(path, body, method, leaving) {
    try {
      const text = body === undefined ? undefined : JSON.stringify(body);
      const res = await w.fetch(endpoint + "/sdk" + path, {
        method: method || "POST",
        headers: headers(),
        body: text,
        keepalive: leaving === true && text.length < MAX_BODY, // survives the page closing
        credentials: "omit",
        mode: "cors",
      });
      let json = null;
      try {
        json = await res.json();
      } catch {
        /* no body */
      }
      return { status: res.status, retryAfter: Number(res.headers.get("Retry-After")) || 0, json };
    } catch {
      return { status: 0, retryAfter: 0, json: null }; // no connection, or the reply was lost
    }
  }

  let dead = false; // the key isn't active: stop
  let blocked = false; // events are off for the account: wait for the next config
  async function loadConfig() {
    let cached = null;
    try {
      cached = JSON.parse(store(K_CONFIG) || "null");
    } catch {
      /* ignore */
    }
    if (cached && Date.now() - cached.t < 3600000 && cached.c) {
      applyConfig(cached.c);
      return;
    }
    const res = await call("/config", undefined, "GET");
    if (res.status === 200 && res.json) {
      applyConfig(res.json);
      blocked = false;
      store(K_CONFIG, JSON.stringify({ t: Date.now(), c: res.json }));
    } else if (res.status === 404) {
      dead = true;
      warn("This publishable key isn't active. Check data-key.", "dead");
    } else if (cached && cached.c) applyConfig(cached.c);
  }

  // ---- the queue: oldest first, kept on this device until the server has it ----
  const gone = new Set(); // ids this tab sent or dropped (another tab's copy of the queue may still list them)
  const flat = (v) =>
    typeof v === "boolean" ||
    (typeof v === "number" && isFinite(v)) ||
    (typeof v === "string" && v.length <= 2000);
  function plain(raw, items) {
    const out = {};
    if (!raw || typeof raw !== "object") return out;
    for (const k of Object.keys(raw)) {
      const v = raw[k];
      if (k === "__proto__" || k.length > 64) continue;
      if (flat(v)) out[k] = v;
      else if (items && k === "items" && Array.isArray(v))
        out[k] = v.slice(0, 50).map((it) => plain(it, false));
    }
    return out;
  }
  const good = (e) =>
    e &&
    typeof e === "object" &&
    INSTALL.test(e.i) &&
    typeof e.id === "string" &&
    e.id.length > 0 &&
    e.id.length <= 128 &&
    typeof e.t === "string" &&
    e.t.length > 0 &&
    e.t.length <= 64 &&
    typeof e.o === "string" &&
    !isNaN(Date.parse(e.o));
  function readQueue(text) {
    let list = [];
    try {
      list = JSON.parse(text || "[]");
    } catch {
      /* damaged: start again */
    }
    return Array.isArray(list)
      ? list.filter(good).map((e) => ({ i: e.i, id: e.id, t: e.t, o: e.o, p: plain(e.p, WEB.indexOf(e.t) >= 0) }))
      : [];
  }
  let queue = legacy ? [] : readQueue(store(K_QUEUE));
  const save = () => {
    if (!legacy) store(K_QUEUE, JSON.stringify(queue));
  };
  w.addEventListener("storage", (e) => {
    // another tab's events join this tab's queue (a repeated id is sent once)
    if (legacy || e.key !== K_QUEUE) return;
    const have = new Set(queue.map((x) => x.id));
    for (const x of readQueue(e.newValue)) if (!have.has(x.id) && !gone.has(x.id)) queue.push(x);
  });
  function trim() {
    while (queue.length > cfg.maxQueue) {
      gone.add(queue.shift().id);
      api.dropped += 1;
    }
    if (gone.size > 5000) gone.clear();
  }
  function prune() {
    const oldest = Date.now() - cfg.ageDays * 86400000 + 60000;
    queue = queue.filter((e) => Date.parse(e.o) > oldest || (gone.add(e.id), false));
  }
  function done(batch) {
    const ids = new Set(batch.map((e) => e.id));
    for (const id of ids) gone.add(id);
    queue = queue.filter((e) => !ids.has(e.id));
    save();
  }
  function take() {
    const batch = [];
    let size = 200;
    for (const e of queue) {
      if (batch.length >= cfg.batch || e.i !== queue[0].i) break;
      size += JSON.stringify(e).length + 20;
      if (batch.length && size > MAX_BODY) break;
      batch.push(e);
    }
    return batch;
  }

  // ---- sending: one batch at a time, retries with jittered backoff ----
  let busy = false;
  let tries = 0;
  let retryTimer = null;
  let tick = null;
  api._waits = [];
  const wait = (ms) => {
    api._waits.push(ms);
    if (api._waits.length > 20) api._waits.shift();
  };

  async function flush(now, leaving) {
    if (legacy) return legacyFlush(leaving === true);
    if (busy || dead || !cfg.on || (blocked && !now)) return;
    if (retryTimer) {
      if (!now) return; // still backing off
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (nav.onLine === false) return;
    busy = true;
    try {
      for (;;) {
        prune();
        if (!queue.length) {
          tries = 0;
          save();
          break;
        }
        const batch = take();
        const res = await call(
          "/events",
          {
            install_id: batch[0].i,
            events: batch.map((e) => ({ id: e.id, type: e.t, occurred_at: e.o, properties: e.p })),
          },
          "POST",
          leaving,
        );
        const s = res.status;
        if (s === 200) {
          done(batch);
          tries = 0;
        } else if (s === 0 || cfg.statuses.indexOf(s) >= 0) {
          tries += 1;
          if (tries > cfg.tries) {
            tries = 0; // stay queued; the next trigger tries again
            break;
          }
          let ms = Math.random() * Math.min(cfg.cap, cfg.base * Math.pow(cfg.mult, tries - 1));
          if ((s === 429 || s === 503) && res.retryAfter)
            ms = Math.max(Math.min(res.retryAfter * 1000, 3600000), ms);
          wait(ms);
          retryTimer = setTimeout(() => {
            retryTimer = null;
            flush(true);
          }, ms);
          break;
        } else if (s === 403) {
          blocked = true; // events are off for this account: keep them, ask again at the next config
          break;
        } else if (s === 404) {
          dead = true;
          warn("This publishable key isn't active. Check data-key.", "dead");
          break;
        } else {
          done(batch); // 400, 413 and the like: the same batch would be refused again
          warn("Loyaltte refused a batch of events (" + s + "): it was dropped.", "poison");
        }
      }
    } finally {
      busy = false;
      arm();
    }
  }
  function arm() {
    if (tick || !queue.length || legacy) return;
    tick = setTimeout(() => {
      tick = null;
      flush(false);
    }, cfg.every * 1000);
  }

  // ---- the previous API (a website key, lyt_…): unchanged, until the page is moved ----
  function legacyPost(path, body, leaving) {
    body.key = key;
    const payload = JSON.stringify(body);
    if (leaving && nav.sendBeacon) {
      try {
        if (nav.sendBeacon(endpoint + path, new Blob([payload], { type: "text/plain" }))) return;
      } catch {
        /* fall through */
      }
    }
    try {
      w.fetch(endpoint + path, {
        method: "POST",
        body: payload,
        headers: { "Content-Type": "text/plain" },
        mode: "no-cors",
        credentials: "omit",
        keepalive: true,
      });
    } catch {
      /* never break the page */
    }
  }
  function legacyFlush(leaving) {
    if (tick) clearTimeout(tick);
    tick = null;
    while (queue.length)
      legacyPost(
        "/pos/v1/events",
        {
          events: queue.splice(0, 20).map((e) => ({
            id: e.id,
            type: WEB.indexOf(e.t) >= 0 ? "web." + e.t : e.t,
            occurred_at: e.o,
            anonymous_id: e.i,
            properties: e.p,
          })),
        },
        leaving,
      );
  }

  // ---- events ----
  function enqueue(type, props) {
    if (dead || !cfg.on) return;
    try {
      w.dispatchEvent(new CustomEvent("loyaltte:event", { detail: { name: type, url: w.location.href } }));
    } catch {
      /* old browsers: no announcement */
    }
    queue.push({ i: visitor, id: random(), t: type, o: new Date().toISOString(), p: props });
    trim();
    save();
    if (legacy) {
      if (queue.length >= 20) legacyFlush(false);
      else if (!tick) tick = setTimeout(() => legacyFlush(false), 2000);
    } else if (queue.length >= cfg.batch) flush(false);
    else arm();
  }
  const num = (v) => {
    const n = typeof v === "string" ? parseFloat(v) : v;
    return typeof n === "number" && isFinite(n) && n >= 0 ? n : undefined;
  };
  const text = (v, max) => (v === undefined || v === null || v === "" ? undefined : String(v).slice(0, max));
  function address(raw) {
    // no query string or #fragment (an email in an address never leaves the page), except utm_* tags
    try {
      const u = new URL(raw, w.location.href);
      if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
      const keep = [];
      u.searchParams.forEach((v, k) => {
        if (k.toLowerCase().indexOf("utm_") === 0) keep.push(k + "=" + encodeURIComponent(v));
      });
      return text(u.origin + u.pathname + (keep.length ? "?" + keep.join("&") : ""), 2000);
    } catch {
      return undefined;
    }
  }
  const item = (raw) => {
    raw = raw || {};
    return {
      product_id: text(raw.id || raw.productId || raw.sku, 128),
      name: text(raw.name, 200),
      category: text(raw.category, 120),
      price: num(raw.price),
      quantity: num(raw.quantity),
    };
  };
  function cart(raw) {
    raw = raw || {};
    const list = Array.isArray(raw.items) ? raw.items.slice(0, 50) : [];
    let count = 0;
    const items = list.map((x) => {
      const it = item(x);
      count += it.quantity || 1;
      return plain(it, false);
    });
    const out = {
      cart_value: num(raw.value),
      currency: text(raw.currency, 3),
      item_count: raw.itemCount !== undefined ? num(raw.itemCount) : count,
      items,
    };
    while (items.length && JSON.stringify(out).length > MAX_PROPS) items.pop(); // the API takes 4 KB per event
    return out;
  }
  let lastPage = null;
  api.pageViewed = () => {
    const href = w.location.href;
    if (href === lastPage) return;
    lastPage = href;
    enqueue("page_viewed", plain({ url: address(href), title: text(d.title, 300), referrer: address(d.referrer) }));
  };
  api.productViewed = (product) => {
    const p = item(product);
    enqueue(
      "product_viewed",
      plain({
        url: address(w.location.href),
        product_id: p.product_id,
        product_name: p.name,
        category: p.category,
        price: p.price,
        currency: text((product || {}).currency, 3),
      }),
    );
  };
  api.cartUpdated = (c) => enqueue("cart_updated", plain(cart(c), true));
  api.checkoutStarted = (c) => enqueue("checkout_started", plain(cart(c), true));
  api.track = (name, properties) => {
    if (typeof name !== "string" || !name.trim()) return;
    const clean = name.trim().slice(0, 64);
    if (RESERVED.test(clean)) {
      warn("“" + clean + "” is a name Loyaltte writes itself; pick another.", "r" + clean);
      return;
    }
    enqueue(clean, plain(properties, false));
  };
  api.flush = () => flush(true);
  api.pending = () => queue.length;
  api.anonymousId = api.installId = () => visitor;

  // ---- who the customer is: only a signature made on the brand's server says so ----
  let session = null; // in memory only
  api.identify = async function (who) {
    try {
      if (typeof who === "function") who = await who(visitor);
      else if (who && typeof who.then === "function") who = await who;
    } catch {
      warn("The function given to identify() failed.", "idfn");
      return { ok: false, status: "error" };
    }
    who = who || {};
    const customer = who.customerId !== undefined ? who.customerId : who.customer_id;
    if (!customer || !who.signature || !who.timestamp) {
      if (legacy) {
        // the older, unverified way: still sent while Loyaltte allows it for this account
        const body = {
          anonymous_id: visitor,
          phone: text(who.phone, 32),
          email: text(who.email, 254),
          external_id: text(who.externalId || who.external_id, 128),
        };
        warn("identify({ phone | email }) is the older, unverified way and is being retired: sign customers in with a signature from your server (a publishable key, lak_…).", "legacy-id");
        if (body.phone || body.email || body.external_id) {
          legacyFlush(false);
          legacyPost("/pos/v1/identify", body, false);
        }
        return { ok: false, status: "unverified" };
      }
      warn(
        who.phone || who.email || who.externalId || who.external_id
          ? "identify({ phone | email }) is no longer sent from the browser: anyone could claim any phone number. Sign the customer in with identify({ customerId, timestamp, signature }), the signature made on your server."
          : "identify needs { customerId, timestamp, signature }, signed on your server.",
        "unsigned",
      );
      return { ok: false, status: "unsigned" };
    }
    if (legacy) {
      warn("Verified identify needs a publishable key (lak_…) in data-key, not a website key.", "legacy-key");
      return { ok: false, status: "unsupported" };
    }
    flush(true); // what happened before sign-in goes first
    const res = await call("/identify", {
      install_id: visitor,
      customer_id: String(customer).slice(0, 128),
      timestamp: Number(who.timestamp),
      signature: String(who.signature),
      bind: who.bind === "none" ? undefined : "install",
    });
    const j = res.json || {};
    if (res.status === 200 && j.status === "signed_in") {
      session = j.session || null;
      return { ok: true, status: "signed_in", firstName: j.first_name || null };
    }
    if (res.status === 200) return { ok: false, status: j.status || "not_member" };
    const message = (j.error && j.error.message) || "no connection";
    warn("identify failed: " + message, "id" + res.status);
    return { ok: false, status: "error", code: res.status, message };
  };
  api.signOut = async function () {
    await flush(true);
    const old = visitor;
    visitor = newVisitor(); // the next person on this browser is not the last one
    const s = session;
    session = null;
    const res = await call("/sign-out", { install_id: old, session: s || undefined });
    return { ok: res.status === 200 };
  };

  api.enabled = true;
  w.loyaltte = api;

  // Leaving or hiding the page: send what's waiting.
  w.addEventListener("pagehide", () => flush(true, true));
  d.addEventListener("visibilitychange", () => {
    if (d.visibilityState === "hidden") flush(true, true);
  });
  w.addEventListener("online", () => flush(true));

  if (script && attr("data-auto-page") !== "false") {
    for (const name of ["pushState", "replaceState"]) {
      const original = w.history[name];
      if (typeof original !== "function") continue;
      w.history[name] = function () {
        const result = original.apply(this, arguments);
        setTimeout(api.pageViewed, 0); // after the app updates the title
        return result;
      };
    }
    w.addEventListener("popstate", api.pageViewed);
    api.pageViewed();
  }

  // Calls made before this file loaded (the page's stub kept them).
  for (const call of waiting) if (call && typeof api[call[0]] === "function") api[call[0]].apply(null, call.slice(1));

  if (!legacy) {
    const refresh = () => loadConfig().then(() => flush(false));
    refresh();
    setInterval(refresh, 3600000);
  }
})(window, document);
