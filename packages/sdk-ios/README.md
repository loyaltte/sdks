# LoyaltteSDK for iOS (Swift) 1.0

The native iOS core of Loyaltte: events with an offline queue, push with receipts, the app inbox and the member card, and verified customer sign-in. Swift, iOS 15+, no third-party dependencies (Foundation, UserNotifications, Security, Network). The React Native and Flutter SDKs wrap this library.

This is a 15-minute guide. The contract behind it (API, retry and queue rules, tests) is [`packages/sdk-spec`](../sdk-spec); the concepts (keys, verified sign-in) are in the docs page "Build Loyaltte into your app or website".

## 1. Install (2 minutes)

**Swift Package Manager** (Xcode: File > Add Package Dependencies, or in `Package.swift`):

```swift
.package(url: "https://github.com/loyaltte/sdks.git", from: "1.1.2")
// target dependency:
.product(name: "LoyaltteSDK", package: "loyaltte")
```

The SDK is MIT licensed and published from the public mirror `https://github.com/loyaltte/sdks` (a placeholder until release), which holds the SDK folders and `packages/sdk-spec`. The package manifest is at the root of that repository (SwiftPM requires that) and points at `packages/sdk-ios`, so a git tag of the mirror (`v1.1.0`) is a release. The mirror must include the root `Package.swift`, `LoyaltteSDK.podspec` and `LICENSE`. `packages/sdk-ios/Package.swift` also builds and tests standalone from its own folder (`cd packages/sdk-ios && swift test`; the contract tests read `../sdk-spec`). No registry account is needed.

**CocoaPods:**

```ruby
pod 'LoyaltteSDK', :git => 'https://github.com/loyaltte/sdks.git', :tag => 'v1.1.2'
```

(`pod 'LoyaltteSDK', '~> 1.0'` works once the spec is pushed to CocoaPods trunk, which needs a trunk account: not done yet.)

## 2. Configure (1 minute)

Make a **Publishable (for apps and websites)** key under Settings > App push. It starts with `lak_` and is safe to ship in the app. **Never put a secret key (`lyt_…`) in an app**: `configure` refuses it.

```swift
import LoyaltteSDK

@main struct MyApp: App {
    init() {
        try? Loyaltte.configure(
            publishableKey: "lak_…",
            baseURL: URL(string: "https://api.loyaltte.com")!)   // https only
    }
    var body: some Scene { WindowGroup { ContentView() } }
}
```

`configure` returns at once. In the background the SDK reads the server's config (batch size, flush interval, limits, your account's switches), tells Loyaltte about this install and sends anything queued. Optional settings are in `LoyaltteOptions` (`logLevel`, `appGroup`, `keychainAccessGroup`, ...).

## 3. Sign a customer in: the server signs, the app passes it on (5 minutes)

An app never says who the customer is: anyone can type a phone number. After your customer logs in to **your** system, your **server** signs them in with Loyaltte using the identify secret (Settings > App push) and hands the app a timestamp and a signature. The signature covers the install id, so one copied from a log is useless on another phone.

```swift
// 1. the app tells your server who just logged in, and which install this is:
let install = Loyaltte.installId!                          // "inst_…"
let signed = try await myApi.signLoyaltteIdentity(customerId: "KAV-1029", installId: install)

// 2. the app gives Loyaltte what your server returned:
let result = try await Loyaltte.identify(
    customerId: "KAV-1029", signature: signed.signature, timestamp: signed.timestamp)
// result.status: .signedIn or .notMember (someone not in the programme)
```

```js
// your server (Node): hex HMAC-SHA256 of "<customer>:<unix seconds>:<install id>"
const timestamp = Math.floor(Date.now() / 1000);
const signature = crypto
  .createHmac("sha256", process.env.LOYALTTE_IDENTIFY_SECRET)
  .update(`${customerId}:${timestamp}:${installId}`)
  .digest("hex");
```

`Loyaltte.signOut()` clears the session on the device at once (even offline) and tells the server when it can. Sign out when your customer logs out, so the next person on a shared phone is not attributed to the last one.

`identify`, `inbox`, `member` and channel consent are online calls: offline they fail at once with `.offline` and are never queued. If the session ends (30 days, or revoked) the SDK drops it and your delegate gets `loyaltteSessionEnded()`: sign the customer in again.

## 4. Events

```swift
Loyaltte.track("product_viewed", properties: ["sku": "K-1029", "price": 499.5])
```

`track` never blocks and never throws. Events are batched (size and interval come from the server), kept on disk while offline (up to 1000, oldest dropped first; events older than 7 days are dropped), retried with jittered exponential backoff honouring `Retry-After` (at most 8 attempts), and each has an id made at `track` time, so a lost reply never double counts. The SDK also flushes when the app goes to the background (`beginBackgroundTask`) and when the connection comes back. `await Loyaltte.flush()` sends now.

Names: lower-case letters, digits and `_`, starting with a letter. Names Loyaltte writes itself (`push_*`, `app_signed_in`, `app_uninstalled`, `web.*`) are refused. Properties: simple values; keys that hold personal data (`email`, `phone`, `mobile`, `name`, `address`, `password`, `token`, also inside nested values) are dropped on the device, exactly as the server drops them. Do not put personal data in events.

## 5. Push (APNs) and the service extension (5 minutes)

In your app delegate, hand over the token and install the notification handling:

```swift
func application(_ app: UIApplication, didFinishLaunchingWithOptions o: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    // After configure. Receipts (delivered / opened / dismissed) and where a tap should go:
    Loyaltte.installNotificationHandling { notification, destination in
        if let url = destination { router.open(url) }          // the button's link, else the push's own
    }
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in
        DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
    }
    return true
}

func application(_ app: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
    Loyaltte.setPushToken(token)     // safe on every launch: an unchanged token sends nothing
}
```

`installNotificationHandling(forwardingTo:onOpen:)` makes a `LoyaltteNotificationCenterDelegate` the notification center's delegate (it keeps it alive, because UNUserNotificationCenter holds its delegate weakly) and forwards to the delegate you already had, so you still decide how a foreground push is presented. If you handle pushes yourself, call `Loyaltte.handleNotificationReceived(userInfo)`, `handleNotificationOpen(userInfo, action:)` and `handleNotificationDismissed(userInfo)`; they return the parsed `LoyaltteNotification` (nil for a push that is not Loyaltte's). Receipts are kept until the server has them. Enable the Push Notifications capability and Background Modes > Remote notifications for silent pushes.

**Notification Service Extension (pictures, buttons, delivered receipt even when the app is closed).** Add a Notification Service Extension target and make it one line:

```swift
import LoyaltteSDK

final class NotificationService: LoyaltteNotificationServiceExtension {
    override var configuration: LoyaltteExtensionConfiguration {
        LoyaltteExtensionConfiguration(appGroup: "group.com.acme.app", keychainAccessGroup: "TEAMID.com.acme.shared")
    }
}
```

Link `LoyaltteSDK` to the extension target, put the same App Group and Keychain access group on the app and the extension (Signing & Capabilities), and pass them in the app too:

```swift
var options = LoyaltteOptions()
options.appGroup = "group.com.acme.app"
options.keychainAccessGroup = "TEAMID.com.acme.shared"
try Loyaltte.configure(publishableKey: "lak_…", baseURL: url, options: options)
```

For a Loyaltte push the extension downloads the picture (`lyt_image`, https only, up to 10 MB), turns `lyt_buttons` into real buttons (b1 to b3) and sends the `delivered` receipt from the extension (the install secret is read from the shared Keychain). Other pushes pass through untouched. Without the groups the extension still shows pictures and buttons; the delivered receipt then comes from the app. The extension has no config and no queue: one try, short timeout.

**Opt-out and the extension.** The extension runs in its own process, so it learns about `Loyaltte.optOut()` from the SDK's state file in the App Group (the same one the app writes: `LoyaltteOptions.appGroup` must be the group the extension uses). It sends the delivered receipt only when it can read that state and the customer has not opted out; with no App Group, a mismatched group or an unreadable file it sends no receipt. The notification itself is always shown. The shared state holds the publishable key, the server address, the install id and the opt-out flag (no secrets: the install secret stays in the Keychain, no customer data).

## 6. Inbox and member card

```swift
let inbox = try await Loyaltte.inbox()                 // newest first; inbox.nextPageCursor for the next page
try await Loyaltte.markRead([inbox.messages[0].id])    // or markAllRead()
try await Loyaltte.delete(["…"])                       // or deleteAll()

let card = try await Loyaltte.member()
card.pointsBalance, card.pointsValue, card.currency, card.tierName
card.memberCode            // the short code a cashier can type
card.qr?.payload           // draw as a QR code; it rotates: ask again after card.qr?.refreshAfter
```

## 7. Consent, opt-out, config, delegate

```swift
await Loyaltte.setPushEnabled(false)                                // this install: works offline, sent when possible
try await Loyaltte.consent()                                        // push state (reachable?) and the customer's channels
try await Loyaltte.setChannelConsent([.sms: true, .email: false]) // the signed-in customer: online
await Loyaltte.optOut()   // pushes stop (server), no events are collected, the queue is deleted. optIn() undoes it.
try await Loyaltte.refreshConfig()                                  // also read at start and at most hourly

Loyaltte.delegate = self   // LoyaltteDelegate, all methods optional, called on the main queue:
// loyaltte(didFail:)            a call was refused or an event dropped (a bad name, a 400)
// loyaltte(pausedStateChanged:isPaused:) .invalidKey, .eventsOff, .pushOff, .optedOut: nothing is lost, events stay queued
// loyaltteSessionEnded()        sign the customer in again
// loyaltte(unsupportedVersion:) this SDK is older than the oldest the platform owner supports: it keeps working
```

Every async method also has a completion-handler form (`Loyaltte.member { result in … }`, called on the main queue). Errors are always `LoyaltteError` (`.code` is a stable string such as `SESSION_ENDED`, `NO_CONNECTION`, `FORBIDDEN`, `CONFLICT`, `INVALID_KEY`).

| Method                                                                                                                                                                                                   | Same on Android / React Native              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `configure(publishableKey:baseURL:debug:logger:delegate:)`                                                                                                                                               | `configure` / `init`                        |
| `identify(customerId:signature:timestamp:)` (bind: "install")                                                                                                                                            | `identify`                                  |
| `signOut()`, `track(_:properties:)`, `flush()`                                                                                                                                                           | same names                                  |
| `setPushToken(_:)` (APNs `Data`), `refreshPushPermission`, `unregisterPush`, `isLoyaltteMessage`, `parseNotification`, `handleNotification…` (open returns the deep link: https or your own scheme only) | `setPushToken`, `handleNotification…`       |
| `inbox()`, `markRead`, `delete`, `member()`                                                                                                                                                              | `getInbox`/`inbox`, `markRead`, `getMember` |
| `consent()`, `setChannelConsent`, `setPushEnabled`, `optOut()`/`optIn()`, `isOptedOut`, `refreshConfig()`, `config`                                                                                      | same concepts                               |

## 8. Privacy

- **Privacy manifest.** `PrivacyInfo.xcprivacy` ships inside the package (Apple requires it for SDKs). It declares `NSPrivacyTracking = false` and no tracking domains. Collected data, all linked to the user and **not** used for tracking: Device ID (the install id and push token, app functionality), User ID (the customer id you pass to `identify`, app functionality), Product Interaction (your events, analytics and app functionality), Other Usage Data (push receipts, app functionality). **Required-reason APIs: none.** The SDK does not use UserDefaults, file timestamps, boot time, disk space or the keyboard APIs. Add the same data types to your app's privacy "nutrition label" if you use the matching features.
- **No personal data in events** (see above). The install id is random, made on first launch, never derived from the IDFA, IDFV or any hardware id, and is not carried into a backup: a reinstall or restored phone is a new install.
- **Secrets.** The install secret, the session and a sign-out still to be sent live in the Keychain (`ThisDeviceOnly`, readable after first unlock, never synced). Nothing secret is written to disk or to logs.
- **Network.** HTTPS only, TLS 1.2 or newer, App Transport Security untouched, no certificate bypass, no cookies or cache. The only plain-HTTP address accepted is `localhost` or `127.0.0.1`, in debug builds, for the mock server.
- **Logging** is off by default (`LoyaltteOptions.logLevel = .debug` turns it on). Logs carry ids, counts and status codes, never the key, a session, the install secret or event properties.
- **Opt-out** (`optOut()`) stops collection on the device and pushes on the server.

## 9. Try it without an account

The repository has a mock Loyaltte and a sample app.

```sh
node packages/sdk-spec/mock/server.mjs --port 4012          # key lak_mock_publishable_key_0001
packages/sdk-ios/Sample/run-simulator.sh                     # builds and launches the SwiftUI sample
xcrun simctl push booted com.loyaltte.sample packages/sdk-ios/Sample/sample-push.json   # a push: watch the receipt
```

The sample (`packages/sdk-ios/Sample`, simulator only, never published) configures the SDK, signs in with a fake brand server (debug only), tracks events, shows the member card and inbox and the receipt path of a simulated push. It also contains a Notification Service Extension target. Generate its project with `Sample/generate.sh` (XcodeGen).

## 10. Troubleshooting

| Symptom                                      | Check                                                                                                                                                                           |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `configure` throws `INVALID_CONFIGURATION`   | The key starts with `lak_` (not `lyt_`), and `baseURL` is `https` without `/api/v1`.                                                                                            |
| Nothing arrives, delegate says `.invalidKey` | The publishable key is wrong or turned off (Settings > App push). Make a new one and configure again.                                                                           |
| `identify` fails with `FORBIDDEN`            | Sign `"<customer>:<seconds>:<install id>"` with the identify secret, hex HMAC-SHA256, within 15 minutes, and use the `Loyaltte.installId` of this phone.                        |
| `identify` fails with `NO_CONNECTION`        | Sign-in is an online call and is never queued.                                                                                                                                  |
| Events do not appear                         | They are batched: call `flush()`, or wait for the batch size or interval. A name Loyaltte writes itself is refused (the delegate hears `INVALID_ARGUMENT`). Check `.eventsOff`. |
| A new install shows up on every launch       | The Keychain is not writable (an unsigned build, or a missing Keychain capability): the install secret cannot be kept. Sign the app, even with a development profile.           |
| No push token                                | Push Notifications capability, a real device or a simulator with a push-capable setup, and `registerForRemoteNotifications()` after authorisation.                              |
| Delivered receipts missing for closed apps   | The extension needs the App Group and the Keychain group on both targets (section 5).                                                                                           |
| Need to see what the SDK does                | `options.logLevel = .debug` (ids, counts, statuses only).                                                                                                                       |

## Development

```sh
packages/sdk-ios/scripts/test.sh     # swift test + xcodebuild test on an iOS simulator, with the contract mock started for you
```

The tests: unit tests (queue, retry and jitter on a fake clock, batching, HMAC vectors, event rules, parsing), a **contract scenario player** that runs all of `packages/sdk-spec/contract/scenarios` and a Swift interpreter of all of `contract/vectors`, both against the mock. The development manifest is `packages/sdk-ios/Package.swift`; the install manifest at the repository root mirrors its library target. A new SDK version: change `LoyaltteVersion.current`, the podspec version, then tag `vX.Y.Z` on the mirror.

The minimum is iOS 15: it is the floor Xcode 27's simulator SDK can build and test, so the promised floor is the tested one (`pod lib lint LoyaltteSDK.podspec` passes on the real spec).
