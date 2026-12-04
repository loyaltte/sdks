// Expo config plugin for @loyaltte/sdk-react-native. Add it to app.json / app.config.js:
//
//   "plugins": [["@loyaltte/sdk-react-native", { "ios": { "push": true }, "android": { "fcm": false } }]]
//
// then `npx expo prebuild` (or an EAS build). It cannot run in Expo Go: the bridge is native code, so use a development build.
//
// What it does (nothing else):
//   iOS     adds the LoyaltteSDK pod from github.com/loyaltte/sdks to the Podfile; with `ios.push` also turns on the Push
//           Notifications entitlement (aps-environment) and the remote-notification background mode.
//   Android with `android.fcm` adds the optional loyaltte-sdk-fcm helper (Loyaltte_fcm=true); `android.sdkVersion` picks the
//           SDK tag (Loyaltte_sdkVersion). Nothing is needed otherwise: JitPack is added by the library itself.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { NATIVE, addLoyaltteSdkPod, setGradleProperty } from "./transform.js";

const require = createRequire(import.meta.url);
// @expo/config-plugins comes with `expo`, which an Expo app always has
const { withDangerousMod, withEntitlementsPlist, withGradleProperties, withInfoPlist } = require("@expo/config-plugins");

/**
 * @param {import("@expo/config-types").ExpoConfig} config the Expo config.
 * @param {{ ios?: { sdkTag?: string, push?: boolean, pushEnvironment?: "development" | "production" }, android?: { fcm?: boolean, sdkVersion?: string } }} [options]
 */
export default function withLoyaltte(config, options = {}) {
  const ios = options.ios ?? {};
  const android = options.android ?? {};
  for (const v of [ios.sdkTag, android.sdkVersion]) {
    if (v !== undefined && !/^[A-Za-z0-9._-]+$/.test(v)) throw new Error("@loyaltte/sdk-react-native: sdkTag and sdkVersion are release tags such as v1.0.0.");
  }

  config = withDangerousMod(config, [
    "ios",
    (c) => {
      const podfile = join(c.modRequest.platformProjectRoot, "Podfile");
      writeFileSync(podfile, addLoyaltteSdkPod(readFileSync(podfile, "utf8"), ios.sdkTag ?? NATIVE.iosTag));
      return c;
    },
  ]);

  if (ios.push) {
    config = withEntitlementsPlist(config, (c) => {
      c.modResults["aps-environment"] = ios.pushEnvironment ?? "development";
      return c;
    });
    config = withInfoPlist(config, (c) => {
      const modes = new Set(c.modResults.UIBackgroundModes ?? []);
      modes.add("remote-notification");
      c.modResults.UIBackgroundModes = [...modes];
      return c;
    });
  }

  config = withGradleProperties(config, (c) => {
    const set = (key, value) => {
      const item = c.modResults.find((p) => p.type === "property" && p.key === key);
      if (item) item.value = value;
      else c.modResults.push({ type: "property", key, value });
    };
    set("Loyaltte_sdkVersion", android.sdkVersion ?? NATIVE.androidTag);
    if (android.fcm) set("Loyaltte_fcm", "true");
    return c;
  });

  return config;
}
