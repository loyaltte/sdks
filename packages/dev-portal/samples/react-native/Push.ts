import { Loyaltte } from "../../../sdk-react-native/src/index.ts";

// Whatever push library you use gives you the token and the message data
// (@react-native-firebase/messaging, Expo Notifications, ...).

// region push
export async function onToken(token: string) {
  // Android: the FCM token. iOS: the APNs device token as hex text (provider "fcm" if you use Firebase on iOS).
  await Loyaltte.registerPush(token, { permission: "granted" }); // call again when the token or permission changes
}

export async function onPushReceived(data: Record<string, string> | undefined) {
  await Loyaltte.handleNotificationReceived(data); // records "delivered"; null if it is not Loyaltte's
}

export async function onPushTapped(data: Record<string, string> | undefined, action?: string) {
  const opened = await Loyaltte.handleNotificationOpen(data, { action }); // action: "b1".."b3" for a button
  if (opened?.deepLink) {
    /* navigate to it: check it is https or your own scheme first */
  }
}
// endregion
