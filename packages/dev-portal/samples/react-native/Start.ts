import { Loyaltte } from "../../../sdk-react-native/src/index.ts";

// region init
export function startLoyaltte() {
  Loyaltte.init({
    appKey: "lak_…", // Settings › App push › Make an SDK key. Safe to ship.
    endpoint: "https://api.loyaltte.com", // without /api/v1
    platform: "android", // or "ios"; defaults to react-native's Platform.OS
    // storage: AsyncStorage, // so the install id survives restarts
  });
}
// endregion

// region track
export function onProductViewed() {
  Loyaltte.track("product_viewed", { sku: "K-1", price: 499 });
}
// endregion
