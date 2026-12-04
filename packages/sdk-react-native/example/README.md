# Loyaltte React Native example

A small app that makes real calls through the bridge, on the Android emulator and the iOS simulator, against the contract mock
(no account, no store listing): init, track, push token, sign in (a signature made by a separate "brand server"), inbox, member
card, push receipts, **the offline queue** (go offline, track, come back: the events are delivered once), opt out.

```sh
cd packages/sdk-react-native/example
npm install                       # installs the bridge from ../ as a copy (install-links); after editing the bridge: npm run sdk:sync
npm run mock                      # the contract mock on :4710  (or let scripts/drive.mjs start it)
npm run brand-server              # signs identify; holds the secret, never the app  :4741
npx react-native start            # Metro

# Android (emulator running):  Android reaches your machine at 10.0.2.2
(cd android && ./gradlew :app:installDebug)    # or: npx react-native run-android
# iOS:
(cd ios && pod install)           # LoyaltteSDK comes from this checkout; LOYALTTE_SDK_GIT=1 uses the released tag from git
npx react-native run-ios
```

The driver expects a fresh install each time (`adb shell pm clear com.loyaltteexample`, or uninstall from the simulator): the core remembers the token and receipts it already sent, so a second run against a fresh mock would see nothing re-sent.

`npm run drive -- --platform android --serial emulator-5554` (or `--platform ios --udid <udid>`) presses the buttons from outside, checks
what the mock received and takes screenshots. It starts its own mock so it can take it offline.

Your own account: make `loyaltte.local.json` (git-ignored) with `{ "appKey": "lak_…", "endpoint": "https://…", "brandServer": "https://…" }`.
Only the publishable `lak_` key goes in the app. Screenshots of a run are in [`screenshots/`](screenshots).
