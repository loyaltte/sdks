# Changelog

Releases are tags `react-native-vX.Y.Z` of github.com/loyaltte/sdks. Below 1.0 a minor version can change the API; this file says
so. See the [versioning policy](https://developers.loyaltte.com/versioning/).

## 0.2.1

First release on npm (`npm install @loyaltte/sdk-react-native`), published from github.com/loyaltte/sdks by GitHub Actions with
npm provenance. No code change from 0.2.0.

## 0.2.0

**A thin bridge over the native cores.** The offline queue, batching, retries, consent storage and push handling now live in
the Android (Kotlin) and iOS (Swift) SDKs; this package hands your calls to them through a TurboModule (New Architecture).
One implementation per platform instead of a second one in TypeScript.

### Added

- Native module for Android (`com.github.loyaltte.sdks:loyaltte-sdk:android-v0.1.1`, from JitPack) and iOS (the `LoyaltteSDK` pod,
  from `github.com/loyaltte/sdks` tag `v1.1.0`). Events are kept on the phone across restarts and offline spells, sent in
  batches the server tunes, and counted once.
- `Loyaltte.getInstallId()` (your server signs `customerId:timestamp:installId`), `getStatus()`, `refreshConfig()`,
  `consent()`, `setChannelConsent()`, `setPushEnabled()`, `refreshPushPermission()`.
- `Loyaltte.addListener({ onError, onPaused, onSessionEnded, onUnsupportedVersion })`: the native core's callbacks as JS events.
- `LoyaltteError.code` is now the native error code (`SESSION_ENDED`, `NO_CONNECTION`, `FORBIDDEN`, `INVALID_KEY`, ...) and
  `serverCode` is the server's own. Typed as `LoyaltteErrorCode`.
- `init({ debug, appGroup, keychainAccessGroup, engine })`; `engine: "js"` forces the JavaScript client.
- Expo config plugin (`@loyaltte/sdk-react-native` in `plugins`): adds the iOS pod, the push entitlement and the optional Firebase helper.
- `optOut()` also stops event collection and empties the queue (the native behaviour), and survives restarts.

### Changed (read before upgrading)

- **`identify` signatures are install-bound.** Your server signs `HMAC-SHA256(secret, "<customerId>:<timestamp>:<installId>")`,
  with the id from `Loyaltte.getInstallId()`. 0.1 signed the plain `<customerId>:<timestamp>`. The server still accepts
  the plain form for older SDKs, but the native cores always bind, so a plain signature from your server is refused (`FORBIDDEN`).
  This is the one break; the change on your server is one more `:${installId}`. Every server example in the portal shows it.
- `registerPush` now returns `{ installId, reachable, linked }`. `reachable` is `null` when the answer could not be had (offline: the
  registration is kept and sent later). `deviceId` is gone (still returned by the `"js"` engine).
- The native engine registers APNs tokens on iOS (`provider: "apns"`, the default); `"fcm"` is refused with `UNSUPPORTED` there.
  Android takes `"fcm"` and `"hms"`. Pass the token as the hex text you had before.
- `handleNotificationOpen` returns only a safe link: `https`, or a scheme your app declares. Anything else comes back as `null`.
- `Loyaltte.init` returns a `LoyaltteEngine`. `LoyaltteClient` still exists and implements it.
- A secret key (`lyt_...`) or an identify secret (`lps_...`) passed as `appKey` is refused with a clear message.
- Loyaltte shows the install under the native core's name (`android/0.1.1`, `ios/1.0.0`) in the SDK versions table, not `react-native/<v>`.
  (The `"js"` engine still sends `react-native/<version>`.)
- The endpoint must be `https` (plain `http` only for `localhost`/`10.0.2.2` in a development build).
- Without the native module (Expo Go): a development build falls back, with a warning, to the JavaScript engine; a release build
  throws `NATIVE_MODULE_MISSING` so an app can never ship without its queue by accident.
- Requires React Native 0.79 or later with the New Architecture (the default). Not declared as `peerDependencies` in this
  repository only because its pnpm workspace would then install react-native.

### Deprecated (kept for at least one major version)

- `init({ storage, fetch, platform, osVersion, locale, batchSize, flushIntervalMs })`: only the `"js"` engine uses them; the native
  engine keeps its own state and takes batch size and interval from your Loyaltte settings. They are ignored there.
- `InboxMessage.source`: the native cores do not report it. Removed in 1.0.
- `MemberCard.memberCard` (`code`, `qr.token`): still filled in; use `memberCode` and `qrPayload`.

### Security notes

- The `"js"` engine keeps 0.1 behaviour: its opt-out lasts for the session only, and `handleNotificationOpen` returns the link unchecked. Use the native engine in apps.
- Inbox `deepLink` is checked like a push link and `imageUrl` must be `https`, on both platforms.
- `registerPush(null)` now also tells the server on Android (as on iOS) to forget the token.

### Unchanged

`init`, `registerPush`, `identify`, `signOut`, `track`, `flush`, `handleNotificationReceived/Open/Dismissed`, `getInbox`, `markRead`,
`deleteInboxMessages`, `getMember`, `optOut`, `optIn`, `parseNotification`, `LoyaltteClient` and `SDK_VERSION` keep their names and
call shapes; the 0.1 test suite passes unchanged.

## 0.1.0

First release: pure TypeScript over `fetch`. Push registration, receipts, events, the inbox, the member card and opt-out.
