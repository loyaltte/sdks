// The wire between Dart and the native cores (packages/sdk-android, packages/sdk-ios). After editing this file run
//
//   dart run pigeon --input pigeon/messages.dart
//
// (the three generated files are committed). Nothing here is public API: lib/loyaltte_sdk.dart is the public surface and
// turns these `Wire*` classes into its own models.
import 'package:pigeon/pigeon.dart';

@ConfigurePigeon(
  PigeonOptions(
    dartPackageName: 'loyaltte_sdk',
    dartOut: 'lib/src/messages.g.dart',
    kotlinOut: 'android/src/main/kotlin/com/loyaltte/sdk/flutter/Messages.g.kt',
    kotlinOptions: KotlinOptions(package: 'com.loyaltte.sdk.flutter'),
    swiftOut: 'ios/loyaltte_sdk/Sources/loyaltte_sdk/Messages.g.swift',
  ),
)
/// How the SDK is started.
class WireConfig {
  WireConfig({
    required this.publishableKey,
    required this.baseUrl,
    required this.debug,
    this.iosAppGroup,
    this.iosKeychainAccessGroup,
  });

  /// The `lak_` key.
  String publishableKey;

  /// The API address without `/api/v1`.
  String baseUrl;

  /// Native debug logging.
  bool debug;

  /// iOS only: App Group shared with a Notification Service Extension.
  String? iosAppGroup;

  /// iOS only: Keychain access group shared with the extension.
  String? iosKeychainAccessGroup;
}

/// `IdentifyResult`.
class WireIdentifyResult {
  WireIdentifyResult({required this.signedIn, this.firstName, this.sessionExpiresAt});
  bool signedIn;
  String? firstName;
  String? sessionExpiresAt;
}

/// One button on a push.
class WireNotificationButton {
  WireNotificationButton({required this.id, required this.label, required this.deepLink});
  String id;
  String label;
  String deepLink;
}

/// A parsed Loyaltte push.
class WireNotification {
  WireNotification({
    required this.messageId,
    required this.buttons,
    required this.silent,
    required this.data,
    this.deepLink,
    this.imageUrl,
  });
  String messageId;
  String? deepLink;
  String? imageUrl;
  List<WireNotificationButton> buttons;
  bool silent;
  Map<String, String> data;
}

/// One inbox message.
class WireInboxMessage {
  WireInboxMessage({
    required this.id,
    required this.title,
    required this.body,
    required this.data,
    required this.read,
    this.imageUrl,
    this.deepLink,
    this.messageId,
    this.createdAt,
  });
  String id;
  String title;
  String body;
  String? imageUrl;
  String? deepLink;
  Map<String, Object?> data;
  String? messageId;
  String? createdAt;
  bool read;
}

/// One page of the inbox.
class WireInbox {
  WireInbox({required this.messages, required this.unread, required this.more, this.nextPageCursor});
  List<WireInboxMessage> messages;
  int unread;
  bool more;
  String? nextPageCursor;
}

/// The member card.
class WireMember {
  WireMember({
    required this.pointsBalance,
    required this.currency,
    required this.rewards,
    required this.vouchers,
    this.firstName,
    this.pointsValue,
    this.pointsExpiringSoon,
    this.tierName,
    this.memberCode,
    this.qrPayload,
    this.qrExpiresAt,
    this.qrRefreshAfter,
    this.sessionExpiresAt,
  });
  String? firstName;
  int pointsBalance;
  String? pointsValue;
  String currency;
  int? pointsExpiringSoon;
  String? tierName;
  String? memberCode;
  String? qrPayload;
  String? qrExpiresAt;
  String? qrRefreshAfter;
  List<Map<String, Object?>> rewards;
  List<Map<String, Object?>> vouchers;
  String? sessionExpiresAt;
}

/// One channel's yes or no.
class WireChannelConsent {
  WireChannelConsent({required this.channel, required this.subscribed, required this.status});
  String channel;
  bool subscribed;
  String status;
}

/// Push state and channel consent.
class WireConsent {
  WireConsent({required this.channels, this.pushOptedOut, this.pushReachable});
  bool? pushOptedOut;
  bool? pushReachable;
  List<WireChannelConsent> channels;
}

/// What the SDK knows about itself right now.
class WireStatus {
  WireStatus({
    required this.platform,
    required this.sdkVersion,
    required this.signedIn,
    required this.optedOut,
    required this.features,
    this.installId,
    this.supported,
    this.minSupportedVersion,
  });

  /// `android` or `ios`.
  String platform;
  String sdkVersion;
  String? installId;
  bool signedIn;
  bool optedOut;
  bool? supported;
  String? minSupportedVersion;
  Map<String, bool> features;
}

/// An error as it travels in an event (calls that fail throw a `FlutterError` instead).
class WireError {
  WireError({required this.code, required this.message, required this.nativeCode, this.status, this.serverCode});
  String code;
  String message;
  String nativeCode;
  int? status;
  String? serverCode;
}

/// Something the native listener / delegate reported. `kind` is `error`, `paused`, `sessionEnded` or `unsupportedVersion`.
class WireEvent {
  WireEvent({required this.kind, this.error, this.reason, this.paused, this.minSupportedVersion});
  String kind;
  WireError? error;

  /// `invalidKey`, `eventsOff`, `pushOff` or `optedOut`.
  String? reason;
  bool? paused;
  String? minSupportedVersion;
}

@HostApi()
abstract class LoyaltteHostApi {
  /// Starts the native core. Throws `INVALID_CONFIGURATION` for a bad key or address.
  void start(WireConfig config);

  @async
  WireStatus status(bool refresh);

  @async
  WireIdentifyResult identify(String customerId, String signature, int timestamp);

  @async
  void signOut();

  @async
  void track(String name, Map<String, Object?> properties);

  @async
  void flush();

  /// `provider` is `fcm`, `hms` or `apns`; `token` null means "forget it" (Android) or "ask iOS for the APNs token".
  @async
  void registerPush(String? token, String provider, String? permission);

  @async
  void unregisterPush();

  @async
  void refreshPushPermission();

  @async
  void setPushEnabled(bool enabled);

  @async
  WireNotification? parseNotification(Map<String, String> data);

  /// `kind` is `delivered` or `dismissed`.
  @async
  WireNotification? handleNotification(String kind, Map<String, String> data);

  /// Returns the destination only when it is safe to open (https, or this app's own scheme).
  @async
  String? handleNotificationOpen(Map<String, String> data, String? action);

  @async
  WireInbox getInbox(String? before);

  @async
  int markRead(List<String>? ids);

  @async
  int deleteMessages(List<String>? ids);

  @async
  WireMember getMember();

  @async
  WireConsent consent();

  @async
  WireConsent setChannelConsent(Map<String, bool> channels);

  @async
  void optOut();

  @async
  void optIn();
}

@EventChannelApi()
abstract class LoyaltteEventsApi {
  WireEvent events();
}
