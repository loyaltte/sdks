import { Loyaltte } from "../../../sdk-react-native/src/index.ts";

declare const __DEV__: boolean | undefined; // React Native defines it

// region init
export function startLoyaltte() {
  Loyaltte.init({
    appKey: "lak_…", // Settings › App push › Make an SDK key. Safe to ship.
    endpoint: "https://api.loyaltte.com", // without /api/v1
    debug: __DEV__, // logs what the native core does; never keys, sessions or event properties
  });
}
// endregion

// region track
export function onProductViewed() {
  Loyaltte.track("product_viewed", { sku: "K-1", price: 499 });
}
// endregion
