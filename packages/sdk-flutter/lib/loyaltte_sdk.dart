/// Loyaltte for Flutter: a thin bridge over the native Android and iOS SDKs, so the offline event queue, retries,
/// consent storage and push receipts have one implementation per platform.
///
/// Start with `Loyaltte.init`, then `track`, `identify`, `getInbox` and `getMember`. See
/// https://developers.loyaltte.com/get-started/flutter/.
library;

import 'src/exceptions.dart';
import 'src/models.dart';
import 'src/platform_interface.dart';

export 'src/exceptions.dart';
export 'src/models.dart';

/// The SDK. Every member is static: configure once at launch, then call it from anywhere.
///
/// Calls that talk to the network throw [LoyaltteException]. [track] never throws for network reasons: events are queued
/// on the phone and sent later.
abstract final class Loyaltte {
  static LoyaltteSdkPlatform get _p => LoyaltteSdkPlatform.instance;

  /// What the native core reports on its own: background failures, paused states, an ended session and an unsupported
  /// SDK version. A broadcast stream; events that happen while nothing listens are not replayed.
  static Stream<LoyaltteEvent> get events => _p.events;

  /// Starts the SDK. Call it once, early (`main()` after `WidgetsFlutterBinding.ensureInitialized()`).
  ///
  /// [publishableKey] is the `lak_...` key from Settings > App push; it is safe to ship in the app. A secret key
  /// (`lyt_...`) or an identify secret (`lps_...`) is refused. [baseUrl] must be https (plain http is accepted only for
  /// the loopback addresses of a debug build: `10.0.2.2` on the Android emulator, `127.0.0.1` on the iOS simulator).
  ///
  /// [iosAppGroup] and [iosKeychainAccessGroup] are for an iOS Notification Service Extension that sends receipts.
  ///
  /// Throws [LoyaltteException] with [LoyaltteErrorCode.invalidConfiguration] for an unusable key or address.
  static Future<void> init({
    required String publishableKey,
    String baseUrl = 'https://api.loyaltte.com',
    bool debug = false,
    String? iosAppGroup,
    String? iosKeychainAccessGroup,
  }) {
    // Defence in depth: the native cores check too, but a wrong key must never even cross the bridge.
    if (publishableKey.startsWith('lyt_') || publishableKey.startsWith('lps_')) {
      throw const LoyaltteException(
        LoyaltteErrorCode.invalidConfiguration,
        'That is a secret. Never put it in an app: use the publishable key (lak_...) from Settings > App push.',
      );
    }
    if (!publishableKey.startsWith('lak_')) {
      throw const LoyaltteException(
        LoyaltteErrorCode.invalidConfiguration,
        'The publishable key starts with lak_ (Settings > App push).',
      );
    }
    return _p.init(
      publishableKey: publishableKey,
      baseUrl: baseUrl,
      debug: debug,
      iosAppGroup: iosAppGroup,
      iosKeychainAccessGroup: iosKeychainAccessGroup,
    );
  }

  /// What the SDK knows about itself: version, install id, signed-in and opted-out state, and whether this version is
  /// supported. With [refresh] it first asks the server for its config.
  static Future<LoyaltteStatus> status({bool refresh = false}) => _p.status(refresh);

  /// This install's id. Send it to your server when it asks for a signature: the signature covers it.
  static Future<String?> installId() async => (await status()).installId;

  /// Signs a customer in.
  ///
  /// The app never says who the customer is. [signature] and [timestamp] come from **your server**, which signs
  /// `customerId:timestamp:installId` with the identify secret (hex HMAC-SHA256). The secret never goes into the app.
  /// The signature is valid for 15 minutes and works on this install only. Sign-in is online-only.
  ///
  /// Throws [LoyaltteException]: [LoyaltteErrorCode.forbidden], [LoyaltteErrorCode.noConnection],
  /// [LoyaltteErrorCode.conflict], [LoyaltteErrorCode.validation], [LoyaltteErrorCode.invalidKey].
  static Future<IdentifyResult> identify({
    required String customerId,
    required String signature,
    required int timestamp,
  }) {
    if (customerId.isEmpty) {
      throw const LoyaltteException(LoyaltteErrorCode.invalidArgument, 'customerId is empty.');
    }
    return _p.identify(customerId, signature, timestamp);
  }

  /// Signs out: the session and the link to the customer are cleared at once, even offline.
  static Future<void> signOut() => _p.signOut();

  /// Records an event. It is queued on the phone, kept across restarts and offline spells, sent in batches and counted
  /// once. You do not need to await it. Does nothing while the customer has opted out. Properties named like personal
  /// data (`email`, `phone`, `name`...) are dropped on the phone.
  static Future<void> track(String name, [Map<String, Object?> properties = const {}]) => _p.track(name, properties);

  /// Sends what is queued now. Whatever cannot be sent stays queued.
  static Future<void> flush() => _p.flush();

  /// Tells Loyaltte this install's push token.
  ///
  /// On Android pass the FCM token (for example from `firebase_messaging`) with [PushProvider.fcm], and again from its
  /// token-refresh stream. On iOS the SDK registers APNs tokens only: pass [PushProvider.apns] with the token as hex, or
  /// no [token] at all to let the plugin ask iOS for the APNs token itself. [permission] is used on iOS; Android reads it.
  static Future<void> registerPush({
    String? token,
    PushProvider provider = PushProvider.fcm,
    PushPermission? permission,
  }) => _p.registerPush(token, provider, permission);

  /// Removes this install from push: the server stops sending to it.
  static Future<void> unregisterPush() => _p.unregisterPush();

  /// Call after the user answers the notification-permission dialog.
  static Future<void> refreshPushPermission() => _p.refreshPushPermission();

  /// Turns pushes to this install on or off; works offline.
  static Future<void> setPushEnabled(bool enabled) => _p.setPushEnabled(enabled);

  /// Reads Loyaltte's fields (`lyt_*`) out of a push's data without recording anything; `null` for other pushes.
  static Future<LoyaltteNotification?> parseNotification(Map<String, Object?> data) =>
      _p.parseNotification(_strings(data));

  /// Call when a Loyaltte push arrives: records a `delivered` receipt.
  static Future<LoyaltteNotification?> handleNotificationReceived(Map<String, Object?> data) =>
      _p.handleNotification('delivered', _strings(data));

  /// Call when the customer swipes a push away: records `dismissed`.
  static Future<LoyaltteNotification?> handleNotificationDismissed(Map<String, Object?> data) =>
      _p.handleNotification('dismissed', _strings(data));

  /// Call when the customer taps a push or one of its buttons ([action] is `b1` to `b3`): records `opened` and returns
  /// where to go, only if it is `https` or one of your own app's links; otherwise `null`.
  static Future<String?> handleNotificationOpen(Map<String, Object?> data, {String? action}) =>
      _p.handleNotificationOpen(_strings(data), action);

  /// The signed-in customer's inbox, newest first, 50 a page. Pass the previous page's [Inbox.nextPageCursor] as [before].
  static Future<Inbox> getInbox({String? before}) => _p.getInbox(before);

  /// Marks inbox messages read (every message when [ids] is omitted). Returns how many changed.
  static Future<int> markRead([List<String>? ids]) => _p.markRead(ids);

  /// Deletes inbox messages (every message when [ids] is omitted). Returns how many were deleted.
  static Future<int> deleteMessages([List<String>? ids]) => _p.deleteMessages(ids);

  /// The member card: points, tier, member code and the QR payload for the till.
  static Future<Member> getMember() => _p.getMember();

  /// This install's push state and, when signed in, the customer's own yes or no per channel.
  static Future<Consent> consent() => _p.consent();

  /// Records the signed-in customer's own choice per channel. Call it only when they chose.
  static Future<Consent> setChannelConsent(Map<ConsentChannel, bool> channels) =>
      _p.setChannelConsent({for (final e in channels.entries) e.key.name: e.value});

  /// The customer opts out of Loyaltte in your app: pushes stop, events are no longer collected and the queue is emptied.
  /// Survives restarts and works offline.
  static Future<void> optOut() => _p.optOut();

  /// Reverses [optOut].
  static Future<void> optIn() => _p.optIn();

  static Map<String, String> _strings(Map<Object?, Object?> data) => {
        for (final e in data.entries)
          if (e.key != null && e.value != null) e.key.toString(): e.value.toString(),
      };
}
