import { describe, expect, it, vi } from "vitest";
import type { Spec } from "./NativeLoyaltte";
import { LoyaltteError } from "./errors";
import { NativeEngine } from "./nativeEngine";
import { SDK_VERSION } from "./version";

const KEY = "lak_test_publishable_key_0001";

function fakeNative(overrides: Partial<Record<keyof Spec, unknown>> = {}) {
  let emit: ((e: object) => void) | undefined;
  const calls: Array<[string, unknown[]]> = [];
  const rec =
    (name: string, result: unknown = undefined) =>
    (...args: unknown[]) => {
      calls.push([name, args]);
      return Promise.resolve(result);
    };
  const native = {
    onLoyaltteEvent: (cb: (e: object) => void) => {
      emit = cb;
      return { remove: () => undefined };
    },
    configure: rec("configure"),
    getInstallId: rec("getInstallId", "install-1"),
    registerPush: rec("registerPush", { installId: "install-1", reachable: true, linked: false }),
    identify: rec("identify", { status: "signed_in", firstName: "Asha" }),
    signOut: rec("signOut"),
    track: (...args: unknown[]) => void calls.push(["track", args]),
    flush: rec("flush"),
    handleNotification: rec("handleNotification", "https://shop.example/offer"),
    getInbox: rec("getInbox", {
      messages: [{ id: "m1", title: "Hi", body: "b", read: false }],
      unread: 1,
      more: false,
    }),
    markRead: rec("markRead", 1),
    deleteMessages: rec("deleteMessages", 1),
    getMember: rec("getMember", {
      pointsBalance: 1240,
      currency: "pts",
      tierName: "Gold",
      memberCode: "K7",
    }),
    consent: rec("consent", {}),
    setChannelConsent: rec("setChannelConsent", {}),
    setPushEnabled: rec("setPushEnabled"),
    optOut: rec("optOut"),
    optIn: rec("optIn"),
    getStatus: rec("getStatus", {
      sdkVersion: "android/0.1.1",
      installId: "install-1",
      signedIn: true,
      optedOut: false,
    }),
    refreshConfig: rec("refreshConfig", {}),
    refreshPushPermission: rec("refreshPushPermission"),
    ...overrides,
  } as unknown as Spec;
  return { native, calls, emit: (e: object) => emit?.(e) };
}

const config = { appKey: KEY, endpoint: "https://api.loyaltte.com/" };

describe("NativeEngine", () => {
  it("configures the core once, with a normalised endpoint, before any call", async () => {
    const f = fakeNative();
    const e = new NativeEngine(f.native, config);
    await e.getInstallId();
    expect(f.calls[0]![0]).toBe("configure");
    expect(f.calls[0]![1][0]).toMatchObject({ appKey: KEY, endpoint: "https://api.loyaltte.com" });
    expect(f.calls.filter(([n]) => n === "configure")).toHaveLength(1);
  });

  it("refuses secret keys and plain-http endpoints before touching the native module", () => {
    const f = fakeNative();
    expect(() => new NativeEngine(f.native, { ...config, appKey: "lyt_live_secret" })).toThrow();
    expect(
      () => new NativeEngine(f.native, { ...config, appKey: "lps_identify_secret" }),
    ).toThrow();
    expect(
      () => new NativeEngine(f.native, { ...config, endpoint: "http://api.loyaltte.com" }),
    ).toThrow(/https/);
    expect(
      () => new NativeEngine(f.native, { ...config, endpoint: "https://user:pw@api.loyaltte.com" }),
    ).toThrow(/credentials/);
    expect(f.calls).toHaveLength(0);
  });

  it("passes identify through as given: the app never signs", async () => {
    const f = fakeNative();
    const e = new NativeEngine(f.native, config);
    const r = await e.identify({ customerId: "c1", signature: "sig", timestamp: 1700000000 });
    expect(r).toEqual({ status: "signed_in", firstName: "Asha" });
    expect(f.calls.find(([n]) => n === "identify")![1]).toEqual(["c1", "sig", 1700000000]);
  });

  it("track is ordered after configure and never throws", async () => {
    const f = fakeNative();
    const e = new NativeEngine(f.native, config);
    e.track("product_viewed", { sku: "K-1" });
    await e.flush();
    expect(f.calls.map(([n]) => n).slice(0, 3)).toEqual(["configure", "track", "flush"]);
  });

  it("maps native rejections to LoyaltteError with the native code, status and server code", async () => {
    const f = fakeNative({
      identify: () =>
        Promise.reject(
          Object.assign(new Error("bad"), {
            code: "FORBIDDEN",
            userInfo: { status: 403, serverCode: "FORBIDDEN" },
          }),
        ),
    });
    const e = new NativeEngine(f.native, config);
    const err = await e.identify({ customerId: "c", signature: "s", timestamp: 1 }).catch((x) => x);
    expect(err).toBeInstanceOf(LoyaltteError);
    expect(err).toMatchObject({ code: "FORBIDDEN", status: 403, serverCode: "FORBIDDEN" });
  });

  it("a refused configuration surfaces on the first call, not as an unhandled rejection", async () => {
    const f = fakeNative({
      configure: () =>
        Promise.reject(Object.assign(new Error("no"), { code: "INVALID_CONFIGURATION" })),
    });
    const e = new NativeEngine(f.native, config);
    await expect(e.getStatus()).rejects.toMatchObject({ code: "INVALID_CONFIGURATION" });
  });

  it("fans native events out to listeners and survives a throwing listener", async () => {
    const f = fakeNative();
    const e = new NativeEngine(f.native, config);
    const onPaused = vi.fn();
    const onSessionEnded = vi.fn();
    const onError = vi.fn();
    e.addListener({
      onSessionEnded: () => {
        throw new Error("listener bug");
      },
    });
    const sub = e.addListener({ onPaused, onSessionEnded, onError });
    f.emit({ type: "paused", reason: "OPTED_OUT", paused: true });
    f.emit({ type: "sessionEnded" });
    f.emit({ type: "error", code: "RETRIES_EXHAUSTED", message: "gave up", status: 503 });
    expect(onPaused).toHaveBeenCalledWith("OPTED_OUT", true);
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: "RETRIES_EXHAUSTED", status: 503 });
    sub.remove();
    f.emit({ type: "sessionEnded" });
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
  });

  it("only sends a receipt for a Loyaltte notification, and returns the checked deep link", async () => {
    const f = fakeNative();
    const e = new NativeEngine(f.native, config);
    expect(await e.handleNotificationOpen({ unrelated: "1" })).toBeNull();
    expect(f.calls.some(([n]) => n === "handleNotification")).toBe(false);
  });

  it("normalises inbox, member and status", async () => {
    const e = new NativeEngine(fakeNative().native, config);
    const inbox = await e.getInbox();
    expect(inbox.unread).toBe(1);
    expect(inbox.messages[0]).toMatchObject({
      id: "m1",
      imageUrl: null,
      deepLink: null,
      read: false,
    });
    const m = await e.getMember();
    expect(m).toMatchObject({ pointsBalance: 1240, tierName: "Gold" });
    expect(m.memberCard?.code).toBe("K7");
    expect(await e.getStatus()).toMatchObject({
      engine: "native",
      sdkVersion: "android/0.1.1",
      signedIn: true,
      bridgeVersion: SDK_VERSION,
    });
  });

  it("markRead 'all' becomes null for the core", async () => {
    const f = fakeNative();
    const e = new NativeEngine(f.native, config);
    await e.markRead("all");
    expect(f.calls.find(([n]) => n === "markRead")![1]).toEqual([null]);
  });
});
