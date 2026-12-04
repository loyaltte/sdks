# @loyaltte/sdk-react-native 0.2.1

Loyaltte for React Native apps: app push registration, delivery/open receipts, events, the app inbox, the member's points and tier, consent and opt-out.

**A thin bridge over the native SDKs.** The offline event queue, batching, retries, consent storage and push handling live in the Android (Kotlin) and iOS (Swift) cores; this package hands your calls to them through a TurboModule (React Native's New Architecture). Events survive restarts and offline spells and are counted once. There is one implementation per platform, not a second one in TypeScript.

|                 |                                                                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Needs           | React Native **0.79+** with the New Architecture (the default since 0.76). Expo: a development build, not Expo Go.                |
| Android core    | `com.github.loyaltte.sdks:loyaltte-sdk:android-v0.1.3` (JitPack, built from the tag of github.com/loyaltte/sdks)                  |
| iOS core        | the `LoyaltteSDK` pod, from github.com/loyaltte/sdks tag `v1.1.2` (iOS 15+)                                                       |
| Source of truth | [`packages/sdk-android`](../sdk-android), [`packages/sdk-ios`](../sdk-ios) and the contract in [`packages/sdk-spec`](../sdk-spec) |

It does not bundle a push library. Your app gets the push token from what it already uses (`@react-native-firebase/messaging`, Expo Notifications, the AppDelegate) and hands it to Loyaltte. When a push arrives or is tapped, your handler passes its data to Loyaltte.

## Install (no registry account needed)

Nothing is on npm or the CocoaPods trunk yet. Everything installs from the public repository, [github.com/loyaltte/sdks](https://github.com/loyaltte/sdks), at a release tag.

**1. The package.** npm cannot install a sub-folder of a git repository, so make a tarball from the tag once, then install that (a real copy, no symlink: Metro and autolinking like it):

```sh
git clone --branch react-native-v0.2.1 --depth 1 https://github.com/loyaltte/sdks.git loyaltte-sdks
(cd loyaltte-sdks/packages/sdk-react-native && npm pack --pack-destination ../../..)
npm install ./loyaltte-sdk-react-native-0.2.1.tgz        # or: yarn add ./loyaltte-sdk-react-native-0.2.1.tgz
```

With pnpm: `pnpm add "github:loyaltte/sdks#path:/packages/sdk-react-native"`.

`package.json` then holds (npm writes the tarball path; pin it to a file you keep, or to a private registry later):

```json
"dependencies": { "@loyaltte/sdk-react-native": "file:./loyaltte-sdk-react-native-0.2.1.tgz" }
```

**2. Android.** Nothing else: autolinking adds the module, and the module adds JitPack and `loyaltte-sdk`. To pin another tag, or to add the optional Firebase helper (`loyaltte-sdk-fcm`), set in `android/gradle.properties`:

```properties
Loyaltte_sdkVersion=android-v0.1.3
Loyaltte_fcm=true
```

If your build forbids repositories declared in modules (`RepositoriesMode.FAIL_ON_PROJECT_REPOS`), add JitPack once in `android/settings.gradle`: `dependencyResolutionManagement { repositories { google(); mavenCentral(); maven { url 'https://jitpack.io' } } }`.

**3. iOS.** `LoyaltteSDK` is a pod from git, so say where in `ios/Podfile`, inside your app's target (before `use_native_modules!`):

```ruby
pod 'LoyaltteSDK', :git => 'https://github.com/loyaltte/sdks.git', :tag => 'v1.1.2'
```

then `cd ios && pod install`. (Swift Package Manager also works for the core alone: `https://github.com/loyaltte/sdks.git`, product `LoyaltteSDK`; the React Native module itself is a pod.)

**4. Expo (development build).** Add the config plugin, then prebuild; it adds the pod line and the optional push entitlement/Firebase flag for you:

```json
{
  "expo": {
    "plugins": [
      ["@loyaltte/sdk-react-native", { "ios": { "push": true }, "android": { "fcm": false } }]
    ]
  }
}
```

```sh
npx expo prebuild && npx expo run:ios   # or run:android, or an EAS development build
```

Expo Go cannot load native modules. In Expo Go a development build still runs, with a warning, on the JavaScript engine (see below); a release build refuses to start.

## Set up

1. In Loyaltte, **Settings › App push**: add your Firebase key (Android) and/or Apple key (iPhone), make an **SDK key** (`lak_…`, the publishable one) and an **identify secret** (for your server only).
2. Start the SDK once, early:

```ts
import { Loyaltte } from "@loyaltte/sdk-react-native";

Loyaltte.init({
  appKey: "lak_…", // publishable: safe to ship. A secret key (lyt_…) or the identify secret is refused.
  endpoint: "https://api.loyaltte.com",
  debug: __DEV__, // logs what the native core does; never keys, sessions or event properties
});
```

3. Register the push token (and again whenever it or the permission changes):

```ts
import messaging from "@react-native-firebase/messaging";

const status = await messaging().requestPermission();
const token = await messaging().getToken(); // Android: the FCM token
await Loyaltte.registerPush(token, {
  permission: status === messaging.AuthorizationStatus.AUTHORIZED ? "granted" : "denied",
});
messaging().onTokenRefresh((t) => Loyaltte.registerPush(t, { permission: "granted" }));
```

On iOS the token is the APNs device token as lower-case hex text (the default provider is `"apns"`). Or hand it over natively: in `AppDelegate`, `LoyaltteRNBridge.didRegisterForRemoteNotifications(withDeviceToken: token)`. On Android 13+, call `Loyaltte.refreshPushPermission()` after the permission dialog.

4. Sign the customer in. **Your server** makes the signature, never the app. It signs the customer **and this install**:

```ts
const installId = await Loyaltte.getInstallId();
const signed = await myBackend.signInWithLoyaltte({ installId }); // { customerId, timestamp, signature }
const { status } = await Loyaltte.identify(signed); // "signed_in", or "not_member"
await Loyaltte.signOut(); // on sign-out
```

```js
// your server (Node): the identify secret never leaves it
const signature = crypto
  .createHmac("sha256", process.env.LOYALTTE_IDENTIFY_SECRET)
  .update(`${customerId}:${timestamp}:${installId}`)
  .digest("hex");
```

**0.2 change:** 0.1 signed the plain `customerId:timestamp`. The native cores always bind the install, so add `:${installId}`.

5. Receipts and taps:

```ts
messaging().onMessage((m) => Loyaltte.handleNotificationReceived(m.data));
messaging().onNotificationOpenedApp(async (m) => {
  const opened = await Loyaltte.handleNotificationOpen(m.data, { action: m.data?.pressAction });
  if (opened?.deepLink) Linking.openURL(opened.deepLink); // already checked: https, or your own scheme
});
```

## Events, inbox, card, consent

```ts
Loyaltte.track("product_viewed", { sku: "K-1029", price: 1499 }); // kept on the phone, sent in batches, counted once
const { messages, unread, more } = await Loyaltte.getInbox();
await Loyaltte.markRead([messages[0].id]); // or "all"
const card = await Loyaltte.getMember(); // pointsBalance, tierName, memberCode, qrPayload…
await Loyaltte.consent(); // this install's push state + the customer's yes/no per channel
await Loyaltte.setChannelConsent({ sms: false }); // only when the customer chose
await Loyaltte.optOut(); // pushes stop AND event collection stops; optIn() undoes it
const status = await Loyaltte.getStatus(); // engine, versions, install id, signed in, opted out, server's minimum version
```

Background problems and state changes from the native core arrive as JS events:

```ts
const sub = Loyaltte.addListener({
  onSessionEnded: () => showSignIn(),
  onError: (e) => console.log(e.code), // NO_CONNECTION, RETRIES_EXHAUSTED, EVENT_REJECTED…
  onPaused: (reason, paused) => {}, // INVALID_KEY, EVENTS_OFF, PUSH_OFF, OPTED_OUT
  onUnsupportedVersion: (min) => {},
});
sub.remove();
```

Errors are `LoyaltteError` with `code` (the native code, typed as `LoyaltteErrorCode`), `status` and `serverCode`. Branch on `code`.

## Architecture

- **TurboModule, New Architecture.** `src/NativeLoyaltte.ts` is the codegen spec (JS ↔ Kotlin/Swift); Android is Kotlin over the Kotlin core, iOS is an Objective-C++ TurboModule over a Swift bridge over the Swift core. Events are a typed codegen `EventEmitter`. The legacy architecture is not supported: React Native removed it in 0.82, and 0.76-0.81 apps that opted out can use the JavaScript engine.
- **Thin.** The bridge converts arguments and results and maps errors; all behaviour (queue, retry, consent, identify) is the core's. Its logic is on plain types so it is unit-tested without React Native (`android/src/test`, `ios/Tests`).
- **Identify stays on your server.** The app only ever passes a signature through; nothing here can sign.
- **Fallback: one, explicit.** The pure-JavaScript client (`LoyaltteClient`, what 0.1 was) is kept for development without the native module and for tests. It is frozen (no persisted queue, no consent calls), so it cannot drift: new features land in the cores. A development build without the native module falls back to it with a warning; a release build throws `NATIVE_MODULE_MISSING`; `init({ engine: "js" })` forces it.

## Develop

```sh
pnpm -C packages/sdk-react-native test          # vitest: the TypeScript layer and the Expo plugin's edits
pnpm -C packages/sdk-react-native type-check
(cd packages/sdk-react-native/ios && swift test)  # the Swift bridge logic against the real iOS core
```

The example app is in [`example/`](example) (Android emulator and iOS simulator, against the contract mock): see its README.
