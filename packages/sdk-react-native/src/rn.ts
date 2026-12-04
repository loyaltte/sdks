/**
 * The few places where this package touches react-native, loaded lazily so the package still loads in Node (the developer
 * portal's sample runner, vitest) where there is no react-native.
 */
import type { Spec } from "./NativeLoyaltte";
import type { Platform } from "./types";

// A module-scoped declaration: Metro sees the literal `require("…")` calls below and bundles them; Node ESM has no
// `require`, so `typeof require` is "undefined" there and everything falls back cleanly.
declare const require: ((id: string) => unknown) | undefined;
declare const __DEV__: boolean | undefined;

/** The native module, or `null` when it is not linked into this app (Expo Go, or no native rebuild yet). */
export function loadNativeModule(): Spec | null {
  try {
    if (typeof require !== "function") return null;
    const mod = require("./NativeLoyaltte") as { default?: Spec | null };
    return mod.default ?? null;
  } catch {
    return null;
  }
}

/** `"android"` or `"ios"` when running inside React Native, else `undefined`. */
export function detectPlatform(): Platform | undefined {
  try {
    if (typeof require !== "function") return undefined;
    const rn = require("react-native") as { Platform?: { OS?: string } };
    const os = rn.Platform?.OS;
    return os === "ios" || os === "android" ? os : undefined;
  } catch {
    return undefined;
  }
}

/** True in a development build (Metro's `__DEV__`). */
export function isDevelopmentBuild(): boolean {
  return typeof __DEV__ !== "undefined" && __DEV__ === true;
}
