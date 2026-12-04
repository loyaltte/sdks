# @loyaltte/sdk-react-native 0.1.0

Loyaltte for React Native apps: app push registration, delivery/open receipts, events, the app inbox, the member's points and tier, and opt-out. TypeScript, no native code, no dependencies.

It doesn't bundle a push library. Your app gets the push token from what it already uses (`@react-native-firebase/messaging`, Expo Notifications, `react-native-notifications`…) and hands it to Loyaltte. When a push arrives or is tapped, your handler passes its data to Loyaltte.

## Set up

1. In Loyaltte, **Settings › App push**: add your Firebase key (Android) and/or Apple key (iPhone), make an **SDK key** (`lak_…`) and an **identify secret** (for your server).
2. Start the SDK once, early:

```ts
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Loyaltte } from "@loyaltte/sdk-react-native";

Loyaltte.init({
  appKey: "lak_…",
  endpoint: "https://api.loyaltte.com",
  storage: AsyncStorage, // keeps the install id and session across restarts
  appVersion: "3.2.0",
  locale: "en-IN",
  // platform: "ios" | "android" — read from react-native's Platform when omitted
});
```

3. Register the push token (and again whenever it or the permission changes):

```ts
import messaging from "@react-native-firebase/messaging";

const status = await messaging().requestPermission();
const token = await messaging().getToken(); // FCM token (Android, or iOS through Firebase)
await Loyaltte.registerPush(token, {
  permission: status === messaging.AuthorizationStatus.AUTHORIZED ? "granted" : "denied",
  // provider: "apns" with a raw APNs device token on iOS (the default on iOS)
});
messaging().onTokenRefresh((t) => Loyaltte.registerPush(t, { permission: "granted" }));
```

On iOS with Firebase, pass `provider: "fcm"`; with a raw APNs token (hex), leave the default.

4. Sign the customer in. **Your server** makes the signature, never the app:

```js
// server (Node)
const timestamp = Math.floor(Date.now() / 1000);
const signature = crypto
  .createHmac("sha256", process.env.LOYALTTE_APP_SECRET)
  .update(`${customer.id}:${timestamp}`)
  .digest("hex");
```

```ts
// app
const { status } = await Loyaltte.identify({ customerId, timestamp, signature });
// "signed_in", or "not_member" for someone who hasn't joined your programme
// On sign-out:
await Loyaltte.signOut();
```

Until an install is signed in it gets no campaign pushes, inbox or points: a phone number typed into the app is never enough.

5. Receipts and taps:

```ts
messaging().onMessage((m) => Loyaltte.handleNotificationReceived(m.data));
messaging().setBackgroundMessageHandler((m) => Loyaltte.handleNotificationReceived(m.data));
messaging().onNotificationOpenedApp(async (m) => {
  const opened = await Loyaltte.handleNotificationOpen(m.data, { action: m.data?.pressAction });
  if (opened?.deepLink) Linking.openURL(opened.deepLink);
});
// When the user swipes a notification away (if your library reports it):
Loyaltte.handleNotificationDismissed(data);
```

A Loyaltte push's data carries `lyt_mid` (message id), `lyt_link` (where a tap goes), `lyt_image`, `lyt_buttons` (JSON: `[{id: "b1", label, deepLink}]`, up to 3) and `lyt_silent` ("1" for a silent push), plus the business's own data keys. `parseNotification(data)` reads them. On Android, FCM doesn't draw buttons itself: draw them from `lyt_buttons` (e.g. with Notifee) and pass the tapped button's id as `action`. On iOS, register categories `LYT_ACTIONS_1` to `LYT_ACTIONS_3` (or the category the campaign names) with actions `b1`…`b3`, and a Notification Service Extension to show `lyt_image`.

## Events, inbox, card, opt-out

```ts
Loyaltte.track("product_viewed", { sku: "K-1029", price: 1499 }); // batched; Loyaltte.flush() on background
const { messages, unread, more } = await Loyaltte.getInbox();
await Loyaltte.markRead([messages[0].id]); // or "all"
await Loyaltte.deleteInboxMessages("all");
const card = await Loyaltte.getMember(); // pointsBalance, tier, rewards, vouchers… (same as the website widget)
await Loyaltte.optOut(); // this install stops getting pushes; optIn() undoes it
```

Events use the install id as their anonymous id, so a signed-in install's events are the customer's (D-157 custom events, source "Mobile app"). Events never create bills or customers.

## REST

Every call is `POST {endpoint}/api/v1/sdk/<path>` with a JSON body holding `app_key`:

| path                         | body                                                                                                               | answer                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| `devices`                    | `install_id, platform (android/ios), token, provider (fcm/apns), push_permission, app_version, os_version, locale` | `device_id, status, linked, reachable`    |
| `identify`                   | `install_id, customer_id, timestamp, signature`                                                                    | `status, session, expires_at, first_name` |
| `sign-out`                   | `install_id, session`                                                                                              | `status`                                  |
| `events`                     | `install_id, events: [{id, type, occurred_at, properties}]` (≤ 100)                                                | `accepted, duplicates, rejected`          |
| `receipts`                   | `install_id, message_id, kind (delivered/opened/dismissed), action (b1..b3)`                                       | `accepted`                                |
| `opt-out`                    | `install_id, opted_out`                                                                                            | `opted_out, reachable`                    |
| `inbox`                      | `session, before?`                                                                                                 | `messages, unread, more`                  |
| `inbox/read`, `inbox/delete` | `session, ids: [...] or "all"`                                                                                     | `updated`                                 |
| `member`                     | `session`                                                                                                          | the member card                           |

## Develop

```sh
pnpm -C packages/sdk-react-native test
pnpm -C packages/sdk-react-native type-check
```
