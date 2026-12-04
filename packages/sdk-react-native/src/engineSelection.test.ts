import { describe, expect, it } from "vitest";
import { Loyaltte } from "./index";

const config = { appKey: "lak_test_publishable_key_0001", endpoint: "https://api.loyaltte.com" };

describe("engine selection", () => {
  it("engine: 'js' forces the frozen JavaScript client", () => {
    expect(Loyaltte.init({ ...config, engine: "js" }).engine).toBe("js");
  });

  it("without the native module a non-development build refuses to start", () => {
    expect(() => Loyaltte.init(config)).toThrow(/native module|NATIVE_MODULE_MISSING/i);
  });

  it("asking for native without the module refuses even in development", () => {
    expect(() => Loyaltte.init({ ...config, engine: "native" })).toThrow();
  });

  it("a secret key is refused whatever the engine", () => {
    expect(() => Loyaltte.init({ ...config, appKey: "lyt_live_x", engine: "js" })).toThrow();
  });
});
