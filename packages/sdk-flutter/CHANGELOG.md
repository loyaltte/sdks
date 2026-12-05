# Changelog

## 0.1.1

First release on [pub.dev](https://pub.dev/packages/loyaltte_sdk) (`flutter pub add loyaltte_sdk`), published from
github.com/loyaltte/sdks by GitHub Actions. The Android core moves to `android-v0.1.3`, which carries the opt-out fixes:
an opted-out user stays opted out when the app registers again, and receipts stop after opt-out. On iOS the Swift package
resolves the newest 1.x core (1.1.2). No Dart API change.

## 0.1.0

First real release. The package is now a Flutter plugin: a thin bridge over the native Loyaltte cores
(`com.github.loyaltte.sdks:loyaltte-sdk` 0.1.1 on Android, the `LoyaltteSDK` Swift package 1.0.0 on iOS), so the offline
queue, batching and retries, consent storage, the Keychain and Keystore secrets and the push receipts have one
implementation per platform. It replaces the earlier pure-Dart draft, which was never compiled or published.

- `Loyaltte.init`, `track`, `flush`, `identify` (verified: the signature is made on your server), `signOut`, `registerPush`,
  `unregisterPush`, `handleNotificationReceived`/`Open`/`Dismissed`, `parseNotification`, `getInbox`, `markRead`,
  `deleteMessages`, `getMember`, `consent`, `setChannelConsent`, `optOut`, `optIn`, `status`.
- `Loyaltte.events`: the native listener / delegate as a typed `Stream` (errors, paused states, ended session, unsupported
  version).
- `LoyaltteException` with a `LoyaltteErrorCode`, the HTTP status, the server's code and the native core's own code.
- Installs as a git dependency (tag `flutter-v0.1.0`); native dependencies resolve from JitPack (Android) and
  github.com/loyaltte/sdks (SwiftPM or CocoaPods). No registry account is needed.
