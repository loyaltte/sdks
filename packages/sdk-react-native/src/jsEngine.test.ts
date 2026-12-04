import { describe, expect, it, vi } from "vitest";

import { LoyaltteClient, LoyaltteError, parseNotification, type KeyValueStore } from "./index";

type Call = { url: string; body: Record<string, unknown> };

function fakeServer(answers: Record<string, unknown> = {}, status: Record<string, number> = {}) {
  const calls: Call[] = [];
  const fetch = vi.fn(async (url: string, init?: { body?: string }) => {
    const path = url.split("/api/v1/sdk/")[1]!;
    const body = JSON.parse(init?.body ?? "{}") as Record<string, unknown>;
    calls.push({ url, body });
    const code = status[path] ?? 200;
    const payload =
      code >= 400 ? { error: { code: "X", message: "refused" } } : (answers[path] ?? {});
    return new Response(JSON.stringify(payload), { status: code });
  });
  return { calls, fetch: fetch as unknown as typeof globalThis.fetch };
}

function store(): KeyValueStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: async (k) => map.get(k) ?? null,
    setItem: async (k, v) => void map.set(k, v),
    removeItem: async (k) => void map.delete(k),
  };
}

const PUSH = {
  lyt_mid: "a1b2c3d4e5f6",
  lyt_link: "kaveri://offers",
  lyt_buttons: JSON.stringify([{ id: "b1", label: "Shop", deepLink: "kaveri://shop" }]),
  offer_id: "42",
};

describe("LoyaltteClient", () => {
  it("refuses a key that isn't an app key", () => {
    expect(() => new LoyaltteClient({ appKey: "lyt_x", endpoint: "https://api" })).toThrow(/lak_/);
  });

  it("registers the install with a stable id and the platform's provider", async () => {
    const server = fakeServer({ devices: { device_id: "d1", reachable: true, linked: false } });
    const kv = store();
    const c = new LoyaltteClient({
      appKey: "lak_test",
      endpoint: "https://api.example/",
      platform: "ios",
      fetch: server.fetch,
      storage: kv,
      appVersion: "2.0.0",
      locale: "en-IN",
    });
    const res = await c.registerPush("ab".repeat(32), { permission: "granted" });
    expect(res).toMatchObject({ deviceId: "d1", reachable: true, linked: false });
    expect(res.installId).toMatch(/^inst_[0-9a-f]{32}$/);
    const { url, body } = server.calls[0]!;
    expect(url).toBe("https://api.example/api/v1/sdk/devices");
    expect(body).toMatchObject({
      app_key: "lak_test",
      platform: "ios",
      provider: "apns",
      push_permission: "granted",
      app_version: "2.0.0",
      locale: "en-IN",
    });
    const install = body.install_id as string;
    expect(install).toMatch(/^inst_[0-9a-f]{32}$/);
    await c.registerPush("cd".repeat(32));
    expect(server.calls[1]!.body.install_id).toBe(install);
    expect(kv.map.get("loyaltte.install_id")).toBe(install);
  });

  it("keeps the session from identify and uses it for the inbox and card", async () => {
    const server = fakeServer({
      identify: { status: "signed_in", session: "sess_12345678901", first_name: "Asha" },
      inbox: {
        messages: [
          {
            id: "m1",
            title: "Hi",
            image_url: null,
            deep_link: "x://",
            data: { offer_id: "1" },
            created_at: "2026-11-13T00:00:00Z",
            read: false,
          },
        ],
        unread: 1,
        more: false,
      },
      "inbox/read": { updated: 1 },
      member: { points_balance: 1200, tier: { name: "Gold" } },
    });
    const c = new LoyaltteClient({
      appKey: "lak_t",
      endpoint: "https://a",
      platform: "android",
      fetch: server.fetch,
    });
    await expect(c.getInbox()).rejects.toBeInstanceOf(LoyaltteError);
    expect(
      await c.identify({ customerId: "9876543210", timestamp: 1, signature: "f".repeat(64) }),
    ).toEqual({ status: "signed_in", firstName: "Asha" });
    const box = await c.getInbox();
    expect(box.unread).toBe(1);
    expect(box.messages[0]!.deepLink).toBe("x://");
    expect(box.messages[0]!.data).toEqual({ offer_id: "1" });
    expect(await c.markRead("all")).toBe(1);
    expect((await c.getMember()).pointsBalance).toBe(1200);
    const inboxCall = server.calls.find((x) => x.url.endsWith("/inbox"))!;
    expect(inboxCall.body.session).toBe("sess_12345678901");
  });

  it("sends receipts and returns the tapped button's link", async () => {
    const server = fakeServer();
    const c = new LoyaltteClient({
      appKey: "lak_t",
      endpoint: "https://a",
      platform: "android",
      fetch: server.fetch,
    });
    const opened = await c.handleNotificationOpen(PUSH, { action: "b1" });
    expect(opened?.deepLink).toBe("kaveri://shop");
    expect(server.calls[0]!.body).toMatchObject({
      message_id: "a1b2c3d4e5f6",
      kind: "opened",
      action: "b1",
    });
    expect(await c.handleNotificationReceived({ hello: "not ours" })).toBeNull();
    expect(server.calls).toHaveLength(1);
  });

  it("batches events and keeps them on a server error", async () => {
    const server = fakeServer({}, { events: 503 });
    const c = new LoyaltteClient({
      appKey: "lak_t",
      endpoint: "https://a",
      platform: "android",
      fetch: server.fetch,
      batchSize: 50,
      flushIntervalMs: 60_000,
    });
    c.track("product_viewed", { sku: "K-1" });
    c.track("added_to_cart", { sku: "K-1" });
    await expect(c.flush()).rejects.toBeInstanceOf(LoyaltteError);
    const events = server.calls[0]!.body.events as { type: string }[];
    expect(events.map((e) => e.type)).toEqual(["product_viewed", "added_to_cart"]);
    await expect(c.flush()).rejects.toBeInstanceOf(LoyaltteError); // still queued
    expect((server.calls[1]!.body.events as unknown[]).length).toBe(2);
  });

  it("opts out and back in", async () => {
    const server = fakeServer();
    const c = new LoyaltteClient({
      appKey: "lak_t",
      endpoint: "https://a",
      platform: "android",
      fetch: server.fetch,
    });
    await c.optOut();
    await c.optIn();
    expect(server.calls.map((x) => x.body.opted_out)).toEqual([true, false]);
  });
});

describe("parseNotification", () => {
  it("reads Loyaltte's fields and the business's data", () => {
    expect(parseNotification(PUSH)).toEqual({
      messageId: "a1b2c3d4e5f6",
      deepLink: "kaveri://offers",
      imageUrl: null,
      buttons: [{ id: "b1", label: "Shop", deepLink: "kaveri://shop" }],
      silent: false,
      data: { offer_id: "42" },
    });
    expect(parseNotification({ aps: {}, lyt_mid: "x123456", lyt_silent: "1" })?.silent).toBe(true);
    expect(parseNotification({ title: "other sender" })).toBeNull();
  });
});
