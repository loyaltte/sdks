#!/usr/bin/env node
// The Loyaltte SDK mock server (D-321): serves the SDK surface of openapi.json from memory, validates every
// request and every answer against the spec, and can misbehave on demand (503s, 429s, a lost reply) so an SDK's
// retry, batching and offline-queue behaviour can be tested without a real account.
//
//   node packages/sdk-spec/mock/server.mjs --port 4010
//
// Zero dependencies. See contract/README.md for how an SDK uses it, and "Control endpoints" below.
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Problem } from "./problem.mjs";
import { validate } from "./schema.mjs";
import { createServerApi, serverSeed } from "./server-api.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const SPEC_PATH = join(HERE, "..", "openapi.json");

export const FIXTURES = {
  publishableKey: "lak_mock_publishable_key_0001",
  identifySecret: "lps_mock_identify_secret_0001",
  customerPhone: "9876500001", // a member: Asha Verma, Gold, 1,240 points
  unknownCustomer: "0000000000", // not a member
  identifyWindowSeconds: 900,
  maxBatch: 100,
  // The Server API (secret keys, /v1/…): obviously fake values.
  secretKey: "lyt_test_contract_00000000000000000000", // every permission the mock serves
  readOnlySecretKey: "lyt_test_contract_readonly_0000000000", // customers:read and points:read only
  revokedSecretKey: "lyt_test_contract_revoked_00000000000", // always 401
  accountId: "2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d",
  storeId: "8a2d4e6f-1b3c-4d5e-8f70-9a1b2c3d4e5f",
  customerId: "3f1c2a9e-5b7d-4c11-9a2e-7d4b8c6e1f20", // the same member as customerPhone, as the Server API sees her
  customerEmail: "asha.verma@example.com",
  customerExternalId: "SHOP-10442",
  maxServerBodyBytes: 2 * 1024 * 1024,
};

const ok = (body) => ({ status: 200, body });

function seed() {
  return {
    devices: new Map(), // install_id -> device
    sessions: new Map(), // session -> { phone, install_id, expires }
    events: new Map(), // event id -> event
    receipts: new Set(),
    requests: [], // everything the server was called with
    failures: [], // queued misbehaviour, consumed in order
    limit: null, // { operation?, max, retry_after, count }
    server: serverSeed(), // the Server API's data (server-api.mjs)
    clockOffset: 0, // seconds added to "now" (to test expiry)
    config: { minVersions: {}, batchSize: 20, flushIntervalSeconds: 30, push: true, events: true },
    consent: { sms: true, whatsapp: true, email: false },
    inbox: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        title: "Welcome to Kaveri Circle",
        body: "50 points on us.",
        image_url: null,
        deep_link: "kaveri://rewards",
        data: {},
        message_id: "mockmsg000001",
        created_at: "2026-12-01T10:00:00+00:00",
        read: false,
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        title: "Diwali offer",
        body: "20% off this week.",
        image_url: null,
        deep_link: null,
        data: {},
        message_id: "mockmsg000002",
        created_at: "2026-12-02T10:00:00+00:00",
        read: true,
      },
    ],
  };
}

export function createMock(spec = JSON.parse(readFileSync(SPEC_PATH, "utf8"))) {
  let state = seed();
  const now = () => Math.floor(Date.now() / 1000) + state.clockOffset;

  // --- routes from the spec ----------------------------------------------------------
  const routes = new Map(); // "METHOD path" -> { operationId, op }
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (op.tags?.includes("SDK"))
        routes.set(`${method.toUpperCase()} ${path}`, { operationId: op.operationId, op });
    }
  }

  const serverApi = createServerApi({ spec, fixtures: FIXTURES, getState: () => state, now });

  const sha = (text) => createHash("sha256").update(text).digest("hex");
  const hmac = (text) => createHmac("sha256", FIXTURES.identifySecret).update(text).digest("hex");
  const safeEqual = (a, b) =>
    a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

  // --- handlers: each takes { body, headers } and returns { status, body } ---------------
  const handlers = {
    getConfig({ headers }) {
      const sdk = String(headers["x-loyaltte-sdk"] ?? "");
      const m = /^([a-z][a-z0-9-]*)\/(\d+(?:\.\d+){0,3}.*)$/.exec(sdk);
      const known = m && spec["x-sdk-platforms"].includes(m[1]);
      const [platform, version] = known ? [m[1], m[2]] : [null, null];
      const minimum = platform ? (state.config.minVersions[platform] ?? null) : null;
      const older = (a, b) => {
        const n = (v) => v.split(/[-+]/)[0].split(".").map(Number);
        const [x, y] = [n(a), n(b)];
        for (let i = 0; i < 4; i++)
          if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
        return false;
      };
      return ok({
        config_version: 1,
        sdk: {
          platform,
          version,
          min_supported_version: minimum,
          supported: minimum && version ? !older(version, minimum) : null,
        },
        features: {
          events: state.config.events,
          push: state.config.push,
          inbox: true,
          member_card: true,
          member_code: true,
          consent: true,
        },
        events: {
          batch_size: state.config.batchSize,
          flush_interval_seconds: state.config.flushIntervalSeconds,
          max_batch_size: FIXTURES.maxBatch,
          max_queue_size: 1000,
          max_body_bytes: 65536,
          max_event_age_days: 7,
        },
        retry: spec["x-retry"],
        identity: { verified_identify_required: true, session_ttl_seconds: 2592000 },
        push: { providers: ["fcm", "apns", "hms"], send_providers: ["fcm", "apns"] },
      });
    },

    registerDevice({ body, headers }) {
      const id = installId(body);
      const platform = body.platform;
      const provider = body.provider ?? (platform === "ios" ? "apns" : "fcm");
      if (
        (provider === "apns" && platform !== "ios") ||
        (provider === "hms" && platform !== "android")
      ) {
        throw new Problem(
          400,
          "VALIDATION_ERROR",
          "provider is fcm, apns (on iOS) or hms (on Android).",
        );
      }
      if (body.token && provider === "apns" && !/^[0-9a-fA-F]{64,200}$/.test(body.token)) {
        throw new Problem(
          400,
          "VALIDATION_ERROR",
          "An APNs device token is hex (64 characters or more).",
        );
      }
      let device = state.devices.get(id);
      requireSecret(device, body, headers);
      const created = !device;
      if (!device)
        device = {
          install_id: id,
          opted_out: false,
          secret_hash: null,
          customer: null,
          token: null,
        };
      if (body.token !== undefined) {
        // A token that moves to another install leaves the first.
        if (body.token)
          for (const other of state.devices.values())
            if (other !== device && other.token === body.token) other.token = null;
        device.token = body.token || null;
      }
      Object.assign(device, {
        platform,
        provider,
        permission: body.push_permission ?? "not_determined",
      });
      let issued;
      if (body.request_device_secret === true && !device.secret_hash) {
        issued = `lds_${randomBytes(24).toString("base64url")}`;
        device.secret_hash = sha(issued);
      }
      // `opted_out: true` stores the install opted out in this same call; absent or false never opts it in.
      if (body.opted_out === true) device.opted_out = true;
      state.devices.set(id, device);
      return ok({
        device_id: device.id ?? (device.id = randomUUID()),
        status: "active",
        created,
        linked: !!device.customer,
        reachable: reachable(device),
        opted_out: !!device.opted_out,
        ...(issued ? { device_secret: issued } : {}),
      });
    },

    unregisterDevice({ body, headers }) {
      const device = state.devices.get(installId(body));
      requireSecret(device, body, headers);
      if (!device?.token) return ok({ unregistered: false, reachable: false });
      device.token = null;
      return ok({ unregistered: true, reachable: false });
    },

    identify({ body, headers }) {
      const id = installId(body);
      const ts = Number(body.timestamp);
      if (Math.abs(now() - ts) > FIXTURES.identifyWindowSeconds)
        throw new Problem(
          400,
          "VALIDATION_ERROR",
          "This sign-in has expired. Make the signature again on your server.",
        );
      const text =
        body.bind === "install" ? `${body.customer_id}:${ts}:${id}` : `${body.customer_id}:${ts}`;
      if (!safeEqual(hmac(text), body.signature))
        throw new Problem(
          403,
          "FORBIDDEN",
          "The signature doesn't match. Check the identify secret on your server.",
        );
      const device = state.devices.get(id);
      requireSecret(device, body, headers);
      if (body.customer_id !== FIXTURES.customerPhone) return ok({ status: "not_member" });
      if (device) device.customer = body.customer_id;
      const session = randomBytes(24).toString("base64url");
      const expires = new Date((now() + 30 * 86400) * 1000).toISOString();
      state.sessions.set(session, {
        phone: body.customer_id,
        install_id: id,
        expires: now() + 30 * 86400,
      });
      return ok({ status: "signed_in", session, expires_at: expires, first_name: "Asha" });
    },

    signOut({ body, headers }) {
      if (body.install_id) {
        const device = state.devices.get(body.install_id);
        requireSecret(device, body, headers);
        if (device) device.customer = null;
      }
      if (body.session) state.sessions.delete(body.session);
      return ok({ status: "signed_out" });
    },

    trackEvents({ body, headers }) {
      requireSecret(state.devices.get(installId(body)), body, headers);
      if (
        body.events.some((e) =>
          /^(push_|app_signed_in|app_uninstalled|web\.)/.test(String(e.type).toLowerCase()),
        )
      )
        throw new Problem(
          400,
          "VALIDATION_ERROR",
          "That is a name Loyaltte writes itself; pick another.",
          { events: "reserved_name" },
        );
      if (!state.config.events)
        throw new Problem(403, "MODULE_OFF", "Event intake is switched off for this account.", {
          module: "event_intake",
        });
      if (body.events.length > FIXTURES.maxBatch)
        throw new Problem(
          400,
          "VALIDATION_ERROR",
          `Send at most ${FIXTURES.maxBatch} events at a time.`,
          { events: "too_many" },
        );
      if (body.events.some((e) => !e.id))
        throw new Problem(400, "VALIDATION_ERROR", "Give every event an id.", {
          events: "id_required",
        });
      let accepted = 0;
      let duplicates = 0;
      const rejected = [];
      body.events.forEach((event, index) => {
        if (!/^[a-z][a-z0-9_]{0,63}$/.test(event.type))
          return rejected.push({
            index,
            id: event.id,
            reason: "an event name needs a letter first, then letters, digits or _ (at most 64)",
          });
        if (event.occurred_at) {
          const at = Date.parse(event.occurred_at);
          if (Number.isNaN(at))
            return rejected.push({ index, id: event.id, reason: "occurred_at is not a date" });
          if (at > Date.now() + 600_000)
            return rejected.push({ index, id: event.id, reason: "occurred_at is in the future" });
          if (at < Date.now() - 7 * 86400_000)
            return rejected.push({
              index,
              id: event.id,
              reason: "occurred_at is more than 7 days ago",
            });
        }
        if (state.events.has(event.id)) return void (duplicates += 1);
        state.events.set(event.id, { ...event, install_id: body.install_id });
        accepted += 1;
      });
      return ok({ accepted, duplicates, rejected, dropped_properties: 0 });
    },

    sendReceipt({ body, headers }) {
      const device = state.devices.get(installId(body));
      requireSecret(device, body, headers);
      if (!device) return ok({ accepted: 0 }); // never registered: not real
      const key = `${body.kind}:${body.message_id}:${body.install_id}`;
      if (state.receipts.has(key)) return ok({ accepted: 0 });
      state.receipts.add(key);
      return ok({ accepted: 1 });
    },

    optOut({ body, headers }) {
      const device = state.devices.get(installId(body));
      if (!device) throw new Problem(404, "NOT_FOUND", "Register the device first.");
      requireSecret(device, body, headers);
      device.opted_out = body.opted_out ?? true;
      return ok({ opted_out: device.opted_out, reachable: reachable(device) });
    },

    setConsent({ body, headers }) {
      const out = {};
      const device = body.install_id ? state.devices.get(installId(body)) : null;
      if ("push" in body && body.push !== null) {
        if (!device) throw new Problem(404, "NOT_FOUND", "Register the device first.");
        requireSecret(device, body, headers);
        device.opted_out = !body.push;
      }
      if (device) out.push = { opted_out: device.opted_out, reachable: reachable(device) };
      if (body.channels || body.session) {
        session(body);
        if (body.channels) Object.assign(state.consent, body.channels);
        out.channels = Object.entries(state.consent).map(([channel, subscribed]) => ({
          channel,
          subscribed,
          status: subscribed ? "opted_in" : "opted_out",
        }));
      }
      return ok(out);
    },

    listInbox({ body }) {
      session(body);
      const messages = state.inbox
        .filter((m) => !m.deleted && (!body.before || m.created_at < body.before))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return ok({
        messages: messages.map(({ deleted, ...m }) => m),
        unread: messages.filter((m) => !m.read).length,
        more: false,
      });
    },

    markInboxRead: (req) => inboxChange(req, "read"),
    deleteInbox: (req) => inboxChange(req, "delete"),

    getMember({ body }) {
      session(body);
      const window = Math.floor(now() / 300);
      return ok({
        first_name: "Asha",
        points_balance: 1240,
        points_value: "310.00",
        currency: "INR",
        points_expiring_soon: 200,
        tier: { name: "Gold" },
        rewards: [],
        vouchers: [],
        session_expires_at: new Date((now() + 86400) * 1000).toISOString(),
        member_card: {
          code: "K7MPQ-3XR9T",
          qr: {
            token: `LYT1.K7MPQ3XR9T.${window.toString(36)}.MOCKMACMOCK`,
            expires_at: new Date((window + 3) * 300_000).toISOString(),
            refresh_after: new Date((window + 1) * 300_000).toISOString(),
          },
        },
      });
    },
  };

  function inboxChange({ body }, action) {
    session(body);
    const target = state.inbox.filter(
      (m) =>
        !m.deleted &&
        (body.ids === "all" || body.ids.includes(m.id)) &&
        (action === "delete" || !m.read),
    );
    for (const m of target) action === "read" ? (m.read = true) : (m.deleted = true);
    return ok({ updated: target.length });
  }

  function installId(body) {
    if (typeof body.install_id !== "string" || !/^[A-Za-z0-9._:-]{8,128}$/.test(body.install_id)) {
      throw new Problem(
        400,
        "VALIDATION_ERROR",
        "Send install_id: the SDK's id for this install (8-128 letters, digits or . _ : -).",
      );
    }
    return body.install_id;
  }
  function requireSecret(device, body, headers) {
    if (!device?.secret_hash) return;
    const given = String(body.device_secret ?? headers["x-loyaltte-device-secret"] ?? "");
    if (!given || !safeEqual(device.secret_hash, sha(given)))
      throw new Problem(
        403,
        "FORBIDDEN",
        "This install's secret is missing or wrong. Register the install again.",
      );
  }
  function session(body) {
    const s = state.sessions.get(body.session);
    if (!s || s.expires < now())
      throw new Problem(404, "NOT_FOUND", "Signed out. Call identify again.");
    return s;
  }
  const reachable = (d) =>
    !!d.token &&
    !d.opted_out &&
    d.provider !== "hms" &&
    ["granted", "provisional"].includes(d.permission);

  // --- the server -------------------------------------------------------------------------
  const send = (res, status, body, headers = {}) => {
    const text = body === undefined ? "" : JSON.stringify(body);
    res.writeHead(status, {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
      "access-control-expose-headers": "Retry-After, X-Request-Id",
      ...headers,
    });
    res.end(text);
  };
  // `withRequestId`: the Server API also puts the id in an X-Request-Id header (the SDK paths don't).
  const fail = (res, p, withRequestId = false) => {
    const requestId = `req_mock_${randomUUID().slice(0, 8)}`;
    send(
      res,
      p.status,
      {
        error: {
          code: p.code,
          message: p.message,
          requestId,
          ...(p.fields ? { fields: p.fields } : {}),
        },
      },
      {
        ...(p.retryAfter ? { "retry-after": String(p.retryAfter) } : {}),
        ...(withRequestId ? { "x-request-id": requestId } : {}),
      },
    );
  };

  // Misbehaviour queued by the test (/__mock/fail) and the rate limit (/__mock/limit), for SDK and Server API
  // calls alike. Returns { done: true } when it answered (or dropped the call) itself, else { queued }.
  function misbehave(route, req, res, withRequestId) {
    const index = state.failures.findIndex(
      (f) => !f.operationId || f.operationId === route.operationId,
    );
    const queued = index >= 0 ? state.failures.splice(index, 1)[0] : null;
    if (queued && !queued.processFirst) {
      if (queued.mode === "drop") return (req.socket.destroy(), { done: true });
      fail(
        res,
        Object.assign(
          new Problem(queued.status ?? 503, queued.code ?? "UNAVAILABLE", "Mock failure."),
          { retryAfter: queued.retry_after },
        ),
        withRequestId,
      );
      return { done: true };
    }
    if (
      state.limit &&
      (!state.limit.operationId || state.limit.operationId === route.operationId)
    ) {
      state.limit.count += 1;
      if (state.limit.count > state.limit.max) {
        fail(
          res,
          Object.assign(
            new Problem(
              429,
              "TOO_MANY_REQUESTS",
              "Too many requests. Slow down and try again in a minute.",
            ),
            { retryAfter: state.limit.retry_after },
          ),
          withRequestId,
        );
        return { done: true };
      }
    }
    return { queued };
  }

  async function readServerBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > FIXTURES.maxServerBodyBytes)
        throw new Problem(
          413,
          "PAYLOAD_TOO_LARGE",
          "The request body is over 2 MB. Send fewer items a call.",
        );
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    if (!raw) return {};
    try {
      const body = JSON.parse(raw);
      if (body === null || typeof body !== "object" || Array.isArray(body)) throw new Error();
      return body;
    } catch {
      throw new Problem(400, "VALIDATION_ERROR", "The body must be a JSON object.");
    }
  }

  // A Server API call: secret key, scopes, Idempotency-Key, the spec's request and answer shapes (server-api.mjs).
  async function serveServer(req, res, url, { route, params }) {
    try {
      const { headers } = req;
      const body = req.method === "POST" ? await readServerBody(req) : {};
      const query = Object.fromEntries(url.searchParams);
      state.requests.push({
        at: Date.now(),
        method: req.method,
        path: url.pathname,
        operationId: route.operationId,
        sdk: headers["x-loyaltte-sdk"] ?? null,
        key: null, // the secret key is never kept, only how it was sent
        auth: serverApi.describeAuth(headers),
        idempotencyKey: headers["idempotency-key"] ?? null,
        query,
        body,
      });
      const outcome = misbehave(route, req, res, true);
      if (outcome.done) return;
      const result = serverApi.handle({ route, params, body, query, headers });
      if (outcome.queued?.processFirst) return req.socket.destroy(); // processed, but the reply is lost
      const requestId = `req_mock_${randomUUID().slice(0, 8)}`;
      send(res, result.status, result.body, { "x-request-id": requestId });
    } catch (error) {
      if (error instanceof Problem) return fail(res, error, true);
      console.error(error);
      return fail(res, new Problem(500, "MOCK_BUG", String(error?.message ?? error)), true);
    }
  }

  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 64 * 1024)
        throw new Problem(
          400,
          "VALIDATION_ERROR",
          "The request is larger than 64 KB. Send less at a time.",
        );
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    if (!raw) return {};
    try {
      const body = JSON.parse(raw);
      if (body === null || typeof body !== "object" || Array.isArray(body)) throw new Error();
      return body;
    } catch {
      throw new Problem(400, "VALIDATION_ERROR", "The body must be a JSON object.");
    }
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://mock");
    try {
      if (url.pathname.startsWith("/__mock/")) return await control(req, res, url);
      if (req.method === "OPTIONS")
        return send(res, 204, undefined, {
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers":
            "Content-Type, X-Loyaltte-Key, X-Loyaltte-SDK, X-Loyaltte-Device-Secret",
        });
      const route = routes.get(`${req.method} ${url.pathname}`);
      const serverRoute = route ? null : serverApi.match(req.method ?? "GET", url.pathname);
      if (serverRoute) return await serveServer(req, res, url, serverRoute);
      if (!route)
        return fail(
          res,
          new Problem(404, "NOT_FOUND", `No SDK route ${req.method} ${url.pathname}.`),
        );
      const headers = req.headers;
      const body = req.method === "POST" ? await readBody(req) : {};
      state.requests.push({
        at: Date.now(),
        method: req.method,
        path: url.pathname,
        operationId: route.operationId,
        sdk: headers["x-loyaltte-sdk"] ?? null,
        key: headers["x-loyaltte-key"] ?? body.app_key ?? null,
        body,
      });

      const outcome = misbehave(route, req, res, false);
      if (outcome.done) return;
      const queued = outcome.queued;

      // The key: header (preferred), bearer, or app_key in the body (the older SDKs).
      const auth = headers.authorization?.toLowerCase().startsWith("bearer lak_")
        ? headers.authorization.slice(7).trim()
        : null;
      if ((headers["x-loyaltte-key"] ?? auth ?? body.app_key) !== FIXTURES.publishableKey)
        throw new Problem(404, "NOT_FOUND", "This app key isn't active.");

      // The request must match the spec.
      const schema = route.op.requestBody?.content?.["application/json"]?.schema;
      if (schema) {
        const problems = validate(schema, body, spec);
        if (problems.length)
          throw new Problem(
            400,
            "VALIDATION_ERROR",
            `The request doesn't match the spec: ${problems.slice(0, 3).join("; ")}`,
            { problems },
          );
      }
      const result = handlers[route.operationId]({ body, headers });

      // The answer must match the spec: the mock can't drift from it either.
      const answer = route.op.responses["200"].content["application/json"].schema;
      const wrong = validate(answer, result.body, spec);
      if (wrong.length)
        return fail(
          res,
          new Problem(500, "MOCK_BUG", `The mock's answer breaks the spec: ${wrong.join("; ")}`),
        );
      if (queued?.processFirst) return req.socket.destroy(); // processed, but the reply is lost
      send(res, result.status, result.body);
    } catch (error) {
      if (error instanceof Problem) return fail(res, error);
      console.error(error);
      return fail(res, new Problem(500, "MOCK_BUG", String(error?.message ?? error)));
    }
  });

  // --- control endpoints: not part of the Loyaltte API, only of the mock -----------------------
  //   POST /__mock/reset                                  forget everything
  //   GET  /__mock/state                                  { devices, sessions, events, receipts, inbox }
  //   GET  /__mock/requests                               every SDK and Server API call received, in order
  //   GET  /__mock/server-state                           the Server API's member (points), events, bills, returns
  //   POST /__mock/fail   {operationId?, status?, retry_after?, mode?: "drop", processFirst?: true}
  //                       the next matching call fails that way (queued: send several for several failures).
  //                       processFirst: the call IS processed, but its reply is lost (a retry then repeats it).
  //   POST /__mock/limit  {operationId?, max, retry_after}  429 after `max` calls (null clears)
  //   POST /__mock/clock  {offset_seconds}                move the server's clock (sign-in expiry)
  //   POST /__mock/config {minVersions?, batchSize?, flushIntervalSeconds?, push?, events?}
  async function control(req, res, url) {
    const name = url.pathname.replace("/__mock/", "");
    const body = req.method === "POST" ? await readBody(req) : {};
    if (name === "reset") {
      state = seed();
      return send(res, 200, { ok: true, fixtures: FIXTURES });
    }
    if (name === "state") {
      return send(res, 200, {
        devices: [...state.devices.values()].map(({ secret_hash, ...d }) => ({
          ...d,
          has_secret: !!secret_hash,
        })),
        sessions: state.sessions.size,
        events: [...state.events.values()],
        receipts: [...state.receipts],
        inbox: state.inbox,
        consent: state.consent,
      });
    }
    if (name === "requests") return send(res, 200, state.requests);
    if (name === "server-state") return send(res, 200, serverApi.publicState());
    if (name === "fail")
      return (state.failures.push(body), send(res, 200, { queued: state.failures.length }));
    if (name === "limit")
      return (
        (state.limit = body.max == null ? null : { ...body, count: 0 }),
        send(res, 200, { ok: true })
      );
    if (name === "clock")
      return ((state.clockOffset = Number(body.offset_seconds ?? 0)), send(res, 200, { ok: true }));
    if (name === "config") return (Object.assign(state.config, body), send(res, 200, state.config));
    return fail(res, new Problem(404, "NOT_FOUND", "No such control endpoint."));
  }

  return {
    server,
    spec,
    listen: (port = 0) =>
      new Promise((resolve) =>
        server.listen(port, "127.0.0.1", () => resolve(server.address().port)),
      ),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const flag = process.argv.indexOf("--port");
  const mock = createMock();
  const port = await mock.listen(flag > 0 ? Number(process.argv[flag + 1]) : 4010);
  console.log(
    `Loyaltte SDK mock on http://127.0.0.1:${port}  (key ${FIXTURES.publishableKey}, identify secret ${FIXTURES.identifySecret})`,
  );
}
