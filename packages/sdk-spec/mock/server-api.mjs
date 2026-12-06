// The Server API half of the mock (D-328): /v1/key, /v1/events, /v1/identify, /v1/customers/*, /v1/bills/preview,
// /v1/bills and /v1/returns, called with a secret key (Bearer or X-API-Key). It keeps one member (FIXTURES.customerId)
// whose points move with every bill and return, so a scenario can prove "recorded once" by reading the balance.
//
// What it enforces, from the spec: the key (401), the operation's permission (403 with fields.scope), the required
// Idempotency-Key on bills and returns (400), the request body (the spec's schema, 400), idempotency (the same key
// and body again: the first answer with `replayed: true`; the same key with another body: 409) and bill and return
// numbers (the same number and the same bill again: replayed; another bill: 409). Every answer is checked against
// the example the spec gives for it (shape.mjs), so the mock can't drift from the spec.
import { createHash, randomUUID } from "node:crypto";

import { Problem } from "./problem.mjs";
import { validate } from "./schema.mjs";
import { shapeProblems } from "./shape.mjs";

const POINT_VALUE_PAISE = 50; // one point is worth Rs 0.50
const EARN_PER_PAISE = 10_000; // one point for every Rs 100 payable
const MONEY = /^(\d{1,12})(?:\.(\d{1,2}))?$/;

export const KEYS = (fixtures) => ({
  [fixtures.secretKey]: {
    id: "5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e",
    scopes: ["bills:write", "customers:read", "events:write", "points:read"],
  },
  [fixtures.readOnlySecretKey]: {
    id: "6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f",
    scopes: ["customers:read", "points:read"],
  },
});

export function serverSeed() {
  return {
    events: new Map(), // event id -> event (events without an id are only counted)
    eventCount: 0,
    links: new Map(), // anonymous_id -> customer id
    idempotency: new Map(), // "<key id>:<Idempotency-Key>" -> { operationId, hash, status, body }
    bills: new Map(), // bill_number -> { fingerprint, answer, record }
    returns: new Map(), // return_number -> { fingerprint, answer }
    customer: {
      balance: 1240,
      earned: 3120,
      redeemed: 2240,
      expiring: 200,
      spend: 4_825_000,
      visits: 14,
    },
  };
}

const canonical = (value) =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
const digest = (value) => createHash("sha256").update(canonical(value)).digest("hex");

/** "4200.50" or 4200.5 -> 420050 (paise); anything else is a 400 naming the field. */
function toPaise(value, field) {
  const text = typeof value === "number" ? String(value) : value;
  const m = typeof text === "string" ? MONEY.exec(text) : null;
  if (!m || (Number(m[1]) === 0 && !Number(m[2] ?? 0)))
    throw new Problem(
      400,
      "VALIDATION_ERROR",
      `${field} must be a positive amount in rupees, like "4200.00".`,
      {
        [field]: "invalid_amount",
      },
    );
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}
const money = (paise) => `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, "0")}`;
const last10 = (phone) => String(phone).replace(/\D/g, "").slice(-10);
const mask = (text, keep) =>
  `${text.slice(0, keep)}${"•".repeat(Math.max(text.length - keep - 2, 3))}${text.slice(-2)}`;

export function createServerApi({ spec, fixtures, getState, now }) {
  const keys = KEYS(fixtures);
  const routes = [];
  for (const [path, item] of Object.entries(spec.paths))
    for (const [method, op] of Object.entries(item))
      if (op.tags?.includes("Server API"))
        routes.push({
          method: method.toUpperCase(),
          path,
          operationId: op.operationId,
          op,
          pattern: new RegExp(`^${path.replace(/\{([^}]+)\}/g, "(?<$1>[^/]+)")}$`),
          literal: !path.includes("{"),
        });
  routes.sort((a, b) => Number(b.literal) - Number(a.literal)); // /customers/lookup before /customers/{id}

  const customerView = (masked) => {
    const c = getState().server.customer;
    return {
      id: fixtures.customerId,
      name: "Asha Verma",
      phone: masked ? mask(fixtures.customerPhone, 2) : fixtures.customerPhone,
      email: masked ? mask(fixtures.customerEmail, 1) : fixtures.customerEmail,
      external_ids: [fixtures.customerExternalId],
      member: true,
      program: "Kaveri Circle",
      tier: "Gold",
      points_balance: c.balance,
      points_value: money(c.balance * POINT_VALUE_PAISE),
      lifetime_spend: money(c.spend),
      visits: c.visits,
      last_visit_at: "2026-11-02T13:10:00+00:00",
      joined_at: "2025-03-09T05:42:00+00:00",
      consent: { whatsapp: "opted_in", sms: "opted_in" },
    };
  };

  /** The member a reference points at; null for no reference at all (a walk-in); 404 for one that matches nobody. */
  function resolve(ref) {
    const given =
      ref && Object.entries(ref).filter(([, v]) => v !== null && v !== undefined && v !== "");
    if (!given?.length) return null;
    const r = Object.fromEntries(given);
    const hit =
      r.external_id === fixtures.customerExternalId ||
      r.customer_id === fixtures.customerId ||
      (r.phone && last10(r.phone) === fixtures.customerPhone) ||
      (r.email && String(r.email).toLowerCase() === fixtures.customerEmail);
    if (!hit) throw new Problem(404, "NOT_FOUND", "Customer not found.");
    return fixtures.customerId;
  }

  function calculate(body) {
    const subtotal = toPaise(body.amount, "amount");
    const customerId = resolve(body.customer);
    const balance = customerId ? getState().server.customer.balance : 0;
    const problems = [];
    let redeem = body.redeem_points ?? 0;
    if (redeem > balance) {
      problems.push("not_enough_points");
      redeem = balance;
    }
    let discount = redeem * POINT_VALUE_PAISE;
    if (discount > subtotal) {
      problems.push("points_exceed_bill");
      redeem = Math.floor(subtotal / POINT_VALUE_PAISE);
      discount = redeem * POINT_VALUE_PAISE;
    }
    const payable = subtotal - discount;
    return {
      subtotal,
      customerId,
      balance,
      problems,
      redeem,
      discount,
      payable,
      earn: customerId ? Math.floor(payable / EARN_PER_PAISE) : 0,
    };
  }

  const handlers = {
    checkKey({ key }) {
      return {
        status: 200,
        body: {
          key_id: key.id,
          mode: "test",
          scopes: key.scopes,
          account: { id: fixtures.accountId, name: "Kaveri Living & Co." },
          stores: [fixtures.storeId],
        },
      };
    },

    serverTrackEvents({ body }) {
      const { server } = getState();
      if (body.events.length === 0)
        throw new Problem(400, "VALIDATION_ERROR", "Send at least one event.", { events: "empty" });
      let accepted = 0;
      let duplicates = 0;
      const rejected = [];
      body.events.forEach((event, index) => {
        const reject = (reason) =>
          rejected.push({ index, ...(event.id ? { id: event.id } : {}), reason });
        if (!/^[a-z][a-z0-9_]{0,63}$/.test(event.type))
          return reject(
            "an event name needs a letter first, then letters, digits or _ (at most 64)",
          );
        if (event.occurred_at) {
          const at = Date.parse(event.occurred_at);
          if (Number.isNaN(at)) return reject("occurred_at is not a date");
          if (at > Date.now() + 600_000) return reject("occurred_at is in the future");
          if (at < Date.now() - 7 * 86400_000) return reject("occurred_at is more than 7 days ago");
        }
        if (event.id && server.events.has(event.id)) return void (duplicates += 1);
        server.eventCount += 1;
        server.events.set(event.id ?? `anon-${server.eventCount}`, event);
        accepted += 1;
      });
      return { status: 200, body: { accepted, duplicates, rejected, dropped_properties: [] } };
    },

    serverIdentify({ body }) {
      const { server } = getState();
      const { phone, email, external_id } = body;
      if (!phone && !email && !external_id)
        throw new Problem(400, "VALIDATION_ERROR", "Give phone, email or external_id.", {
          customer: "required",
        });
      const customerId = resolve({ phone, email, external_id });
      server.links.set(body.anonymous_id, customerId);
      const earlier = [...server.events.values()].filter(
        (e) => e.anonymous_id === body.anonymous_id,
      ).length;
      return { status: 200, body: { status: "linked", earlier_events: earlier } };
    },

    lookupCustomer({ query }) {
      const { phone, email, external_id } = query;
      if (!phone && !email && !external_id)
        throw new Problem(400, "VALIDATION_ERROR", "Give phone, email or external_id.", {
          customer: "required",
        });
      const found = external_id
        ? external_id === fixtures.customerExternalId
        : phone
          ? last10(phone) === fixtures.customerPhone
          : String(email).toLowerCase() === fixtures.customerEmail;
      return {
        status: 200,
        body: found
          ? { found: true, customer: customerView(false) }
          : { found: false, customer: null },
      };
    },

    getCustomer({ params }) {
      customerById(params.customer_id);
      return { status: 200, body: { customer: customerView(true) } };
    },

    getCustomerPoints({ params }) {
      customerById(params.customer_id);
      const c = getState().server.customer;
      return {
        status: 200,
        body: {
          customer_id: fixtures.customerId,
          balance: c.balance,
          lifetime_earned: c.earned,
          lifetime_redeemed: c.redeemed,
          expiring_soon: c.expiring,
        },
      };
    },

    previewBill({ body }) {
      const k = calculate(body);
      return {
        status: 200,
        body: {
          customer_found: !!k.customerId,
          member: !!k.customerId,
          subtotal: money(k.subtotal),
          voucher: null,
          points_balance: k.balance,
          max_redeemable_points: Math.min(k.balance, Math.floor(k.subtotal / POINT_VALUE_PAISE)),
          point_value: money(POINT_VALUE_PAISE),
          redeem_points: k.redeem,
          points_discount: money(k.discount),
          payable: money(k.payable),
          earn: { points: k.earn },
          program_here: true,
          program_note: null,
          referral: null,
          problems: k.problems,
          limit_reached: false,
          points_left_today: null,
          ebill: null,
        },
      };
    },

    recordBill({ body }) {
      const { server } = getState();
      if (body.store_id !== fixtures.storeId)
        throw new Problem(404, "NOT_FOUND", "Store not found.");
      const fingerprint = digest(body);
      const earlier = server.bills.get(body.bill_number);
      if (earlier) {
        if (earlier.fingerprint !== fingerprint)
          throw new Problem(
            409,
            "CONFLICT",
            "That bill number is already used for a different bill.",
          );
        return { status: 201, body: { ...earlier.answer, replayed: true } };
      }
      const k = calculate(body);
      if (k.problems.length)
        throw new Problem(400, "VALIDATION_ERROR", "This bill can't go through.", {
          problems: k.problems,
        });
      const c = server.customer;
      if (k.customerId) {
        c.balance += k.earn - k.redeem;
        c.earned += k.earn;
        c.redeemed += k.redeem;
        c.spend += k.payable;
        c.visits += 1;
      }
      const answer = {
        bill_id: randomUUID(),
        bill_number: body.bill_number,
        customer_id: k.customerId,
        voucher: null,
        points_discount: money(k.discount),
        replayed: false,
        subtotal: money(k.subtotal),
        discount: money(k.discount),
        payable: money(k.payable),
        points_earned: k.earn,
        points_spent: k.redeem,
        referral_points: 0,
        points_balance: k.customerId ? c.balance : 0,
        earn: { points: k.earn },
      };
      server.bills.set(body.bill_number, {
        fingerprint,
        answer,
        subtotal: k.subtotal,
        earn: k.earn,
        spent: k.redeem,
        customerId: k.customerId,
        returned: 0,
      });
      return { status: 201, body: answer };
    },

    recordReturn({ body }) {
      const { server } = getState();
      const bill = server.bills.get(body.bill_number);
      if (!bill) throw new Problem(404, "NOT_FOUND", "Bill not found.");
      const fingerprint = digest(body);
      const earlier = server.returns.get(body.return_number);
      if (earlier) {
        if (earlier.fingerprint !== fingerprint)
          throw new Problem(
            409,
            "CONFLICT",
            "That return number is already used for a different return.",
          );
        return { status: 201, body: { ...earlier.answer, replayed: true } };
      }
      const amount = toPaise(body.amount, "amount");
      if (bill.returned + amount > bill.subtotal)
        throw new Problem(400, "VALIDATION_ERROR", "More than the bill is being returned.", {
          amount: "exceeds_bill",
        });
      const c = server.customer;
      const taken = Math.floor((bill.earn * amount) / bill.subtotal);
      const given = Math.floor((bill.spent * amount) / bill.subtotal);
      bill.returned += amount;
      if (bill.customerId) c.balance += given - taken;
      const answer = {
        bill_id: randomUUID(),
        bill_number: body.bill_number,
        customer_id: bill.customerId,
        customer_name: bill.customerId ? "Asha Verma" : null,
        replayed: false,
        returned_amount: money(amount),
        points_taken_back: taken,
        points_given_back: given,
        points_balance: bill.customerId ? c.balance : 0,
      };
      server.returns.set(body.return_number, { fingerprint, answer });
      return { status: 201, body: answer };
    },
  };

  function customerById(id) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
      throw new Problem(400, "VALIDATION_ERROR", "customer_id is a UUID.", {
        customer_id: "invalid",
      });
    if (id.toLowerCase() !== fixtures.customerId)
      throw new Problem(404, "NOT_FOUND", "Customer not found.");
  }

  /** The key a request carries: Bearer or X-API-Key. `scheme` is how it came (never the key itself). */
  function authenticate(headers) {
    const bearer = /^bearer\s+(\S+)$/i.exec(String(headers.authorization ?? ""));
    const given = bearer?.[1] ?? headers["x-api-key"];
    const scheme = bearer ? "bearer" : headers["x-api-key"] ? "x-api-key" : null;
    const key = given && Object.hasOwn(keys, given) ? keys[given] : undefined;
    if (!key)
      throw new Problem(
        401,
        "UNAUTHORIZED",
        given ? "This key is not active." : "Send your secret key: Authorization: Bearer lyt_…",
      );
    return { key, scheme };
  }

  return {
    routes,
    match(method, pathname) {
      for (const route of routes) {
        if (route.method !== method) continue;
        const m = route.pattern.exec(pathname);
        if (m) return { route, params: m.groups ?? {} };
      }
      return null;
    },
    /** Who is calling, without running anything: for the request log. */
    describeAuth(headers) {
      try {
        return { scheme: authenticate(headers).scheme, valid: true };
      } catch {
        return {
          scheme: headers.authorization ? "bearer" : headers["x-api-key"] ? "x-api-key" : null,
          valid: false,
        };
      }
    },
    /** @returns {{ status: number, body: object }} or throws a Problem. */
    handle({ route, params, body, query, headers }) {
      const { operationId, op } = route;
      const { key } = authenticate(headers);
      const scope = op["x-scope"];
      if (scope && !key.scopes.includes(scope))
        throw new Problem(403, "FORBIDDEN", `This key doesn't have the permission: ${scope}.`, {
          scope,
        });

      const idem = headers["idempotency-key"];
      const needsKey = op["x-idempotent"] === true;
      if (needsKey && (!idem || idem.length > 255))
        throw new Problem(
          400,
          "VALIDATION_ERROR",
          "Send an Idempotency-Key header (1 to 255 characters).",
          {
            "Idempotency-Key": idem ? "too_long" : "required",
          },
        );

      const schema = op.requestBody?.content?.["application/json"]?.schema;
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

      const { server } = getState();
      const slot = needsKey ? `${key.id}:${idem}` : null;
      const hash = digest({ operationId, params, query, body });
      const first = slot ? server.idempotency.get(slot) : null;
      let result;
      if (first) {
        if (first.hash !== hash)
          throw new Problem(
            409,
            "IDEMPOTENCY_KEY_REUSED",
            "This Idempotency-Key was used for a different request.",
          );
        result = { status: first.status, body: { ...first.body, replayed: true } };
      } else {
        result = handlers[operationId]({ key, params, query, body });
        if (slot) server.idempotency.set(slot, { hash, status: result.status, body: result.body });
      }

      // The answer must have the shape the spec's example shows.
      const response = op.responses[String(result.status)];
      const example = response?.content?.["application/json"]?.example;
      const wrong = response
        ? shapeProblems(example, result.body)
        : [`status ${result.status} is not in the spec`];
      if (wrong.length)
        throw new Problem(
          500,
          "MOCK_BUG",
          `The mock's answer breaks the spec: ${wrong.join("; ")}`,
        );
      return result;
    },
    /** For GET /__mock/server-state. */
    publicState() {
      const { server } = getState();
      return {
        customer: { id: fixtures.customerId, ...server.customer },
        events: [...server.events.values()],
        event_count: server.eventCount,
        bills: [...server.bills.values()].map((b) => b.answer),
        returns: [...server.returns.values()].map((r) => r.answer),
        idempotency_keys: server.idempotency.size,
      };
    },
  };
}
