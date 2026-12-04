# loyaltte_sdk (Flutter) 0.1.0

Loyaltte inside a Flutter app: customers sign in safely, you send events, push receipts are recorded, and the app shows the
member card (points, tier, member code, QR for the till) and the message inbox.

This package is a **thin bridge** over the native Loyaltte SDKs ([Android](https://github.com/loyaltte/sdks/tree/main/packages/sdk-android), [iOS](https://github.com/loyaltte/sdks/tree/main/packages/sdk-ios)). The offline
event queue, batching, retries, consent storage and Keychain/Keystore secrets live in those cores, so a fix there is a fix
here. Dart talks to them through [Pigeon](https://pub.dev/packages/pigeon) (type-safe, no hand-written channels).

|           |                                                                                                                                               |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Platforms | Android (minSdk 24) and iOS 15+                                                                                                               |
| Needs     | Flutter 3.32+ (Dart 3.8+). Tested on Flutter 3.50                                                                                             |
| Cores     | Android `loyaltte-sdk` `android-v0.1.1` (JitPack), iOS `LoyaltteSDK` `v1.0.0` (SwiftPM or CocoaPods)                                          |
| Same API  | as the Android, iOS and React Native SDKs (one contract: [`packages/sdk-spec`](https://github.com/loyaltte/sdks/tree/main/packages/sdk-spec)) |

Read [Build Loyaltte into your app or website](https://developers.loyaltte.com/start/how-it-works/) first if you have not: it
explains the two kinds of key and why **your server** signs customers in.

## 1. Install (no registry account needed)

`pubspec.yaml`:

```yaml
dependencies:
  loyaltte_sdk:
    git:
      url: https://github.com/loyaltte/sdks.git
      path: packages/sdk-flutter
      ref: flutter-v0.1.0
```

**Android.** The plugin adds JitPack for Loyaltte's own group to your build (nothing else is ever resolved from JitPack). If
your build forbids that (`RepositoriesMode.FAIL_ON_PROJECT_REPOS`), add it yourself in `android/build.gradle.kts`:

```kotlin
allprojects {
    repositories {
        google()
        mavenCentral()
        maven {
            url = uri("https://jitpack.io")
            content { includeGroupByRegex("com\\.github\\.loyaltte(\\..+)?") }
        }
    }
}
```

and use `minSdk = 24` in `android/app/build.gradle.kts` (Flutter's default).

**iOS, Swift Package Manager** (the default since Flutter 3.44): nothing to add. The plugin's `Package.swift` pulls
`https://github.com/loyaltte/sdks.git` from `1.0.0`.

**iOS, CocoaPods** (if you turned SwiftPM off): the core pod is not on the CocoaPods trunk, so add one line to `ios/Podfile`
inside `target 'Runner'`:

```ruby
pod 'LoyaltteSDK', :git => 'https://github.com/loyaltte/sdks.git', :tag => 'v1.1.2'
```

## 2. Start it

In Loyaltte, **Settings › App push**: make an **SDK key** (`lak_…`, publishable, safe in the app) and an **identify secret**
(`lps_…`, for **your server only**). The plugin refuses a `lyt_…` secret key or an `lps_…` secret at start.

```dart
import 'package:loyaltte_sdk/loyaltte_sdk.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Loyaltte.init(publishableKey: 'lak_…', baseUrl: 'https://api.loyaltte.com');
  runApp(const MyApp());
}
```

`baseUrl` must be `https`. Plain `http` is accepted only for the loopback address of a debug build (`10.0.2.2` on the Android
emulator, `127.0.0.1` on the iOS simulator), for the mock server; allow it in your debug network config (the example shows how).

## 3. Sign the customer in (your server signs)

An app cannot say who the customer is. Your customer signs in to **your** app as they do today. Then:

1. The app asks **your server** to sign them in with Loyaltte, sending `await Loyaltte.installId()`.
2. Your server computes `HMAC-SHA256(identifySecret, customerId + ":" + timestamp + ":" + installId)` (hex) and returns
   `{ customerId, timestamp, signature }`. The identify secret never goes into the app.
3. The app passes the three values on:

```dart
final signed = await myBackend.signInWithLoyaltte(installId: await Loyaltte.installId()); // your own call
final result = await Loyaltte.identify(
  customerId: signed.customerId, signature: signed.signature, timestamp: signed.timestamp);
if (!result.signedIn) { /* not in the programme */ }
await Loyaltte.signOut(); // when they sign out of your app
```

`identify` throws `LoyaltteException` with a code you can act on (`forbidden`, `noConnection`, `conflict`, `validation`).

## 4. Events, inbox, card, consent

```dart
Loyaltte.track('product_viewed', {'sku': 'K-1029', 'price': 499}); // queued on the phone, sent in batches, counted once
final inbox = await Loyaltte.getInbox();                 // inbox.nextPageCursor for the next page
await Loyaltte.markRead([inbox.messages.first.id]);      // or markRead() for all
final card = await Loyaltte.getMember();                 // points, tierName, memberCode, qrPayload
await Loyaltte.setChannelConsent({ConsentChannel.sms: false});
await Loyaltte.optOut();                                 // stops pushes and events, empties the queue; optIn() undoes it
final status = await Loyaltte.status();                  // version, installId, signedIn, optedOut, supported
```

React to what the core reports on its own:

```dart
Loyaltte.events.listen((e) {
  if (e is LoyaltteSessionEndedEvent) { /* show sign-in again */ }
});
```

## 5. Push

The plugin does not bundle a push library. Get tokens and messages from what your app already uses (`firebase_messaging`) and
hand them over; Loyaltte records the receipts.

```dart
// Android: the FCM token, now and whenever it changes
await Loyaltte.registerPush(token: await FirebaseMessaging.instance.getToken());
FirebaseMessaging.instance.onTokenRefresh.listen((t) => Loyaltte.registerPush(token: t));

FirebaseMessaging.onMessage.listen((m) => Loyaltte.handleNotificationReceived(m.data));
FirebaseMessaging.onMessageOpenedApp.listen((m) async {
  final link = await Loyaltte.handleNotificationOpen(m.data); // only https or your own scheme comes back
  if (link != null) router.go(link);
});

// iOS: the SDK registers APNs tokens. With no token, the plugin asks iOS for it and registers it itself
await Loyaltte.registerPush(provider: PushProvider.apns);
```

Push data keys: `lyt_mid`, `lyt_link`, `lyt_image`, `lyt_buttons`, `lyt_silent`, plus your own. `Loyaltte.parseNotification(data)`
reads them. An FCM token on iOS throws `LoyaltteErrorCode.unsupported`: the iOS core sends through APNs.

## Example app

`example/` runs against the contract mock and a tiny stand-in "brand server" that holds the identify secret (the app never
sees it):

```sh
node packages/sdk-spec/mock/server.mjs --port 4720
node packages/sdk-flutter/example/brand-server/server.mjs --port 4721
cd packages/sdk-flutter/example && flutter run
```

To point it at a real account put `{"LOYALTTE_BASE_URL": "…", "LOYALTTE_KEY": "lak_…"}` in `example/dart_defines.local.json`
(git-ignored, never committed) and run `flutter run --dart-define-from-file=dart_defines.local.json`; run the brand server with
`LOYALTTE_IDENTIFY_SECRET` and `CUSTOMER_ID` in its environment. The app itself never holds the identify secret.

## Development

- `dart run pigeon --input pigeon/messages.dart` regenerates the bridge (the three generated files are committed).
- `flutter analyze && flutter test`; `cd android && ./gradlew testDebugUnitTest`; the Swift bridge tests run from
  `example/ios` (`xcodebuild test`).
- Release: tag `flutter-vX.Y.Z` on the public repo (it matches `version` in `pubspec.yaml`).

MIT licence.
