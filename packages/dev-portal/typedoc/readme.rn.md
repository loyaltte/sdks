# Loyaltte SDK for React Native

Push registration, receipts, events, the app inbox and the member card for React Native apps. It is thin by design:
it does not bundle a push library. Your app gets the push token from whatever it already uses
(`@react-native-firebase/messaging`, Expo Notifications, ...) and hands it here.

```ts
Loyaltte.init({ appKey: "lak_…", endpoint: "https://api.loyaltte.com", platform: "android" });
await Loyaltte.registerPush(token, { permission: "granted" });
await Loyaltte.identify(signedByYourServer); // { customerId, timestamp, signature }
Loyaltte.track("product_viewed", { sku: "K-1" });
```

Start with {@link Loyaltte.init}. Written guides: [developers.loyaltte.com/get-started/react-native](https://developers.loyaltte.com/get-started/react-native/).
