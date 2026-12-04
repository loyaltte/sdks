import 'package:loyaltte_sdk/loyaltte_sdk.dart';

// region push
// Android: hand over the FCM token (for example from firebase_messaging), now and whenever it changes.
Future<void> registerAndroidToken(String fcmToken) => Loyaltte.registerPush(token: fcmToken);

// iOS: the SDK registers APNs tokens. With no token the plugin asks iOS for it and registers it itself.
Future<void> registerIosToken() => Loyaltte.registerPush(provider: PushProvider.apns);

// Receipts: pass the message's data in when it arrives and when it is tapped.
Future<void> onPushArrived(Map<String, Object?> data) => Loyaltte.handleNotificationReceived(data);

Future<String?> onPushTapped(Map<String, Object?> data, {String? buttonId}) =>
    Loyaltte.handleNotificationOpen(data, action: buttonId); // only https or your own scheme comes back
// endregion
