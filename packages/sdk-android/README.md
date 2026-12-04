# Loyaltte SDK for Android (Kotlin)

Loyaltte inside a native Android app in about 15 minutes: customers sign in safely, you send events, push reaches the phone, and the app shows the member card (points, tier, member code, QR for the till) and the message inbox.

|                  |                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Artifact         | `com.loyaltte:loyaltte-sdk` (core, no Firebase) and `com.loyaltte:loyaltte-sdk-fcm` (optional Firebase Cloud Messaging helper) |
| Min / target SDK | 23 / 35, Kotlin, coroutines                                                                                                    |
| Dependencies     | `kotlinx-coroutines-android` only. HTTP is `HttpURLConnection`, JSON is `org.json` (part of Android).                          |
| Size             | about 190 KB AAR (core), 12 KB (FCM helper)                                                                                    |
| Same API as      | the iOS, React Native and Flutter SDKs (one contract: [`packages/sdk-spec`](../sdk-spec))                                      |

Read [Build Loyaltte into your app or website](../docs-content/content/integrations/sdks-and-keys.md) first if you have not: it explains the two kinds of key and why **your server** signs customers in.

## 1. Install

The SDK is built by JitPack from a git tag (no account needed on either side). In `settings.gradle.kts`:

```kotlin
dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
        maven("https://jitpack.io")
    }
}
```

In your app's `build.gradle.kts`:

```kotlin
dependencies {
    implementation("com.github.apurvtyagi.loyaltte-sdks:loyaltte-sdk:android-v0.1.0")
    // only if you use Firebase Cloud Messaging for push:
    implementation("com.github.apurvtyagi.loyaltte-sdks:loyaltte-sdk-fcm:android-v0.1.0")
}
```

Other ways, same code:

- **Local Maven** (try an unreleased build): `./gradlew publishToMavenLocal`, add `mavenLocal()` and use `com.loyaltte:loyaltte-sdk:0.1.0`.
- **AAR file**: `./gradlew :loyaltte-sdk:assembleRelease` gives `loyaltte-sdk/build/outputs/aar/loyaltte-sdk-release.aar`; drop it in `libs/` (add `kotlinx-coroutines-android` yourself).
- **Maven Central**: configured but switched off until Loyaltte has publishing credentials (see "Releasing" below).

The library asks for two normal permissions (no prompt): `INTERNET` and `ACCESS_NETWORK_STATE`.

## 2. Start it

Get a **publishable key** (`lak_…`) in Loyaltte under **Settings › App push › Make an SDK key**. It is safe to ship in the app. Never put a secret key (`lyt_live_…`) or the identify secret in an app: the SDK refuses a `lyt_` key at start-up.

```kotlin
class App : Application() {
    override fun onCreate() {
        super.onCreate()
        Loyaltte.init(
            this,
            LoyaltteConfig(
                publishableKey = "lak_…",
                baseUrl = "https://api.loyaltte.com",   // https only
                debug = BuildConfig.DEBUG,               // logs what the SDK does to Logcat (tag "Loyaltte"); off by default
            ),
        )
    }
}
```

`init` returns at once: config, registration and anything queued from last time are handled in the background. Call it once, in `Application.onCreate`.

## 3. Sign the customer in (your server signs)

An app can't say who the customer is: anyone can type a phone number. Your customer signs in to **your** app as they do today. Then:

1. The app asks **your server** to sign them in with Loyaltte, sending `Loyaltte.installId`.
2. Your server computes `HMAC-SHA256(identifySecret, customerId + ":" + timestamp + ":" + installId)` (hex) and returns `{ customerId, timestamp, signature }`. The identify secret (Settings › App push) lives only on your server.
3. The app passes the three values to the SDK:

```kotlin
// your server (Node)
//   const timestamp = Math.floor(Date.now() / 1000);
//   const signature = crypto.createHmac("sha256", process.env.LOYALTTE_IDENTIFY_SECRET)
//     .update(`${customer.id}:${timestamp}:${installId}`).digest("hex");

val signed = myBackend.signInWithLoyaltte(installId = Loyaltte.installId)   // your own call
val result = Loyaltte.identify(signed.customerId, signed.signature, signed.timestamp)  // suspend
if (!result.signedIn) { /* not in the programme */ }
```

The signature is bound to this install, so one copied from a log is useless on another phone, and it expires after 15 minutes. `identify` needs a connection and throws `LoyaltteException` with a code you can act on (`FORBIDDEN` bad or stale signature, `NO_CONNECTION`, `CONFLICT`).

Sign out with `Loyaltte.signOut()`: the session is gone locally at once (even offline) and the server is told as soon as it can be.

## 4. Events

```kotlin
Loyaltte.track("product_viewed", mapOf("sku" to "K-1", "price" to 499))
Loyaltte.track("cart_added", mapOf("sku" to "K-1", "qty" to 2))
```

`track` returns at once and never blocks the UI thread. Events are kept on the phone (survive a restart or a crash), sent in batches (size and interval come from your Loyaltte settings), and **never counted twice**: each has an id made when it was tracked, and a retry after a lost connection sends the same id.

- Keys that look like personal data (`email`, `phone`, `mobile`, `name`, `address`, `password`, `token`, in any case, at any depth) are dropped on the phone. Who the customer is comes only from the signed sign-in.
- Names Loyaltte writes itself (`push_*`, `app_signed_in`, `app_uninstalled`, `web.*`) are refused (the listener hears `EVENT_REJECTED`), and an event over 4 KB of properties is dropped.
- Use the same names everywhere: a key can start a limited number of brand new event names a day.

`Loyaltte.flush()` (a suspend function) sends what is queued now.

## 5. Push

### Firebase Cloud Messaging

Set up Firebase in your app as usual (google-services plugin, `google-services.json`), then add `loyaltte-sdk-fcm`. Either use the ready service:

```xml
<service android:name="com.loyaltte.sdk.fcm.LoyaltteMessagingService" android:exported="false">
  <intent-filter><action android:name="com.google.firebase.MESSAGING_EVENT" /></intent-filter>
</service>
```

or, if you already have a `FirebaseMessagingService`, call the helpers from it:

```kotlin
class MyService : FirebaseMessagingService() {
    override fun onNewToken(token: String) = LoyaltteFcm.onNewToken(token)
    override fun onMessageReceived(message: RemoteMessage) {
        if (!LoyaltteFcm.onMessageReceived(this, message)) { /* not Loyaltte's: handle your own */ }
    }
}
```

`onMessageReceived` records a `delivered` receipt and, when your app is in the foreground (FCM shows nothing itself then), draws the notification with its buttons. A tap goes through `LoyaltteOpenActivity` (it records `opened`, then opens the deep link or your app); a swipe records `dismissed`.

When your app is in the background, FCM draws the notification and a tap launches your launcher activity with the push's data as extras. In that activity, in `onCreate` and `onNewIntent`:

```kotlin
val deepLink: String? = LoyaltteFcm.handleIntent(this, intent)   // records "opened"; returns the link only if it is https or yours
```

Also hand Loyaltte the token you already have at start-up (`FirebaseMessaging.getInstance().token`): `LoyaltteFcm.registerToken(token)`.

Android 13+ asks for the notification permission (`POST_NOTIFICATIONS`) in your app. Tell the SDK the answer so Loyaltte knows whether the phone can be reached: `Loyaltte.refreshPushPermission()` after the permission dialog. The SDK also re-checks every time the app comes to the foreground.

### Without Firebase, or Huawei (HMS)

The core SDK has no push dependency. Any provider plugs in through the same call:

```kotlin
Loyaltte.setPushToken(fcmToken, PushProvider.FCM)
Loyaltte.setPushToken(hmsToken, PushProvider.HMS)   // Huawei: from HmsMessageService.onNewToken
```

Loyaltte stores Huawei tokens but cannot send to them yet. For the receipts, use the core helpers on whatever payload you get (a `Map<String, String>` of the push's data):

```kotlin
Loyaltte.handlePush(data)                         // parses it, records "delivered"
Loyaltte.handleNotificationOpen(data, action)     // records "opened", returns the deep link (action = "b1".."b3" for a button)
Loyaltte.handleNotificationDismissed(data)        // records "dismissed"
Loyaltte.parseNotification(data)                  // just the fields: messageId, deepLink, imageUrl, buttons, data
```

Receipts, like events, are kept until they reach Loyaltte (up to 200, oldest dropped).

## 6. The member card and the inbox

```kotlin
val card = Loyaltte.member()          // suspend; the customer must be signed in
card.pointsBalance; card.tier?.name; card.pointsValue; card.currency
card.memberCode                       // the code to read out at a till, e.g. "K7MPQ-3XR9T"
card.qrPayload                        // the text to draw as a QR code (any QR library: ZXing, ML Kit…)
card.qrRefreshAfter                   // the QR rotates every few minutes: call member() again after this time

val inbox = Loyaltte.inbox()          // newest first; inbox(before = inbox.messages.last().createdAt) for the next page
Loyaltte.markRead(listOf(id)); Loyaltte.markAllRead()
Loyaltte.delete(listOf(id));   Loyaltte.deleteAll()
```

If the session has ended (it lasts about 30 days, or the customer signed out elsewhere) these throw `ErrorCode.SESSION_ENDED` and the listener's `onSessionEnded()` fires: get a fresh signature from your server and call `identify` again. Nothing is retried in a loop.

## 7. Consent and opt-out

```kotlin
Loyaltte.consent()                                     // this install's push state + the customer's yes/no per channel
Loyaltte.setChannelConsent(mapOf("sms" to false))      // the customer's own choice; needs a signed-in customer
Loyaltte.setPushEnabled(false)                         // pushes to this install off (works offline: kept, sent later)
Loyaltte.optOut()                                      // "no thanks" in your app: pushes off AND the SDK stops collecting events
Loyaltte.optIn()
```

`optOut` empties the event queue, survives restarts, and `track` does nothing until `optIn`.

## 8. Errors, paused states and config

```kotlin
Loyaltte.setListener(object : LoyaltteListener {
    override fun onError(error: LoyaltteException) { /* background problems, never personal data */ }
    override fun onPaused(reason: PausedReason, paused: Boolean) { /* INVALID_KEY, EVENTS_OFF, PUSH_OFF, OPTED_OUT */ }
    override fun onSessionEnded() { /* ask your server for a new signature */ }
    override fun onUnsupportedVersion(minSupportedVersion: String?) { /* update the SDK dependency; it keeps working */ }
})
```

Callbacks arrive on the main thread. `Loyaltte.refreshConfig()` re-reads the server's settings (batch size, flush interval, retry numbers, feature flags, minimum supported version); the SDK reads them at start and at most once an hour after, and keeps the last answer when offline.

## 9. How it stays reliable

| What             | How                                                                                                                                                                                                                                                                                                  |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Offline queue    | FIFO, kept in a small append-only file (`noBackupFilesDir`, so Auto Backup never copies an install to another phone). At most 1000 events (oldest dropped first), at most 7 days old.                                                                                                                |
| Batching         | Sent when the queue reaches the batch size, every flush interval in the foreground, when the app goes to the background, when the connection returns, and on `flush()`.                                                                                                                              |
| Retry            | Full jitter backoff (`random(0, min(60s, 1s * 2^n))`), `Retry-After` honoured, at most 8 tries, then the events stay queued for the next trigger. Numbers come from your Loyaltte config.                                                                                                            |
| Safe repeats     | One id per event, unchanged through retries and restarts; the server says "duplicate" and counts it once.                                                                                                                                                                                            |
| Background flush | Lightweight: the SDK flushes when the last activity stops. No WorkManager dependency. If Android kills the process first, the queue is on disk and is sent at the next start. Apps that want guaranteed sending while closed can schedule their own `WorkManager` job that calls `Loyaltte.flush()`. |
| Install secret   | Asked for at first registration, stored encrypted (below), sent as `X-Loyaltte-Device-Secret`: knowing an install id is not enough to change its pushes or forge its receipts.                                                                                                                       |
| Version          | Every request carries `X-Loyaltte-SDK: android/<version>`; Loyaltte shows the versions in use per account.                                                                                                                                                                                           |

## 10. Privacy and security

- **TLS only.** `baseUrl` must be `https`. Plain `http` is accepted only for `10.0.2.2` / `localhost` in a **debuggable** build (the emulator reaching your machine), and your app's network security config must allow it (see the sample). Redirects are never followed, so the key can't be sent to another host.
- **Secrets at rest.** The session and the install secret are encrypted with an AES-256-GCM key in the Android Keystore and stored in the app's private no-backup storage. If the Keystore is unusable, they are kept in memory only (a fresh sign-in after a restart), never in plain text on disk. State calls waiting to be sent (receipts, registration) hold no secret.
- **Nothing sensitive in logs.** Debug logging is off by default and prints operation names, status codes and counts only: never keys, sessions, signatures, tokens, event contents or personal data. `LoyaltteConfig.toString()` does not print the key.
- **No personal data in events**, see section 4. The SDK never sends the customer's phone or email; who they are comes from the signed sign-in.
- **No identifiers beyond the install id**: a random id made once per install (a reinstall makes a new one); no advertising id, no hardware id.

## 11. ProGuard / R8

Nothing to add: the AAR carries its own `consumer-rules.pro` (keeps the public API and the result models). The sample's release build runs R8 with minification on.

## 12. Troubleshooting

Turn on `debug = true` and filter Logcat by the tag `Loyaltte`.

| You see                                            | It means                                                                                                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `IllegalArgumentException … SECRET key`            | You put `lyt_live_…` in the app. Use the publishable `lak_…` key.                                                                                 |
| `IllegalArgumentException … baseUrl must be https` | Use `https://…`. For the emulator + mock only: debuggable build, `http://10.0.2.2:<port>`, and a network security config allowing that host.      |
| `onPaused(INVALID_KEY, true)`                      | The key is wrong or turned off. Fix it; the SDK resumes after a successful config refresh (`Loyaltte.refreshConfig()`).                           |
| `onPaused(EVENTS_OFF, true)`                       | Event intake is switched off for the account. Events are kept (up to 1000) and sent after it is switched on.                                      |
| `identify` throws `FORBIDDEN`                      | The signature is wrong, older than 15 minutes, or not made with this install's id (`Loyaltte.installId`) and the same customer id.                |
| `identify` throws `CONFLICT`                       | Signing in is not set up (make an identify secret in Settings › App push) or is busy; try later.                                                  |
| `SESSION_ENDED`                                    | The session ended. Sign in again.                                                                                                                 |
| Pushes never arrive                                | `consent().push` says `reachable = false`: no token yet, notification permission denied (Android 13+), the install opted out, or provider is HMS. |
| Events not in Loyaltte yet                         | They are batched: wait the flush interval, or call `flush()`. Offline events wait on the phone.                                                   |
| `error:EVENT_REJECTED`                             | A reserved name or an over-4 KB event. See section 4.                                                                                             |

## Build, test, sample (for maintainers)

```sh
export JAVA_HOME=$(brew --prefix openjdk@17)/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools      # platform android-35, build-tools 35.0.0

./gradlew build test                     # builds, lints and runs the JVM tests incl. the contract suite (needs node: it starts the mock)
./gradlew :loyaltte-sdk:assembleRelease  # the AAR
./gradlew publishToMavenLocal            # ~/.m2: com.loyaltte:loyaltte-sdk(-fcm):<version>
```

- **Contract suite.** `ContractVectorTest` runs every wire vector and `ContractScenarioTest` plays every scenario from [`packages/sdk-spec/contract`](../sdk-spec/contract) against the mock (`node packages/sdk-spec/mock/server.mjs --port 4011`, started by the test; `LOYALTTE_MOCK_PORT` overrides the port, `LOYALTTE_CONTRACT_REQUIRED=1` turns a missing node into a failure instead of a skip). Unit tests cover the queue, retry and jitter (fake clock, seeded random), the identity HMAC vectors, batching, privacy and URL rules.
- **Emulator smoke test** (real Keystore, files, HTTP, connectivity): start the mock on 4011, boot the AVD headless, then `./gradlew :loyaltte-sdk:connectedDebugAndroidTest`:

  ```sh
  $ANDROID_HOME/emulator/emulator -avd loyaltte_test -no-window -no-audio -no-snapshot &
  node packages/sdk-spec/mock/server.mjs --port 4011 &
  ./gradlew :loyaltte-sdk:connectedDebugAndroidTest
  ```

- **Sample app** (`sample/`, emulator only, never published): `./gradlew :sample:installDebug`. It signs in through a fake "brand server" that exists only in debug builds, tracks events, shows the member card (with its QR) and the inbox, and simulates a push receipt. It talks to the mock at `10.0.2.2:4011`.

### Releasing

1. Tag the commit: `git tag android-v0.1.0 && git push origin android-v0.1.0`. JitPack builds it with [`jitpack.yml`](../../jitpack.yml) (repo root; it builds this folder). Open `https://jitpack.io/#apurvtyagi/loyaltte-sdks` once to trigger the build and read the log. JitPack builds public repositories for free.
2. The version in the artifact and in `X-Loyaltte-SDK` comes from `-PVERSION_NAME` (the tag without `android-v`), default `0.1.0` in the root `build.gradle.kts`.
3. **Maven Central is configured and disabled.** `publishing.gradle.kts` adds the Sonatype repository and signing only when `-PpublishToCentral=true` and `centralUsername`, `centralPassword`, `signingKey`, `signingPassword` exist in `~/.gradle/gradle.properties`. Nothing secret is in the repo. It needs a Central Portal account with the `com.loyaltte` namespace verified.
