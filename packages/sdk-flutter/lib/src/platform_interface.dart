import 'package:plugin_platform_interface/plugin_platform_interface.dart';

import 'models.dart';
import 'pigeon_platform.dart';

/// What a platform implementation provides. The default one talks to the native cores through Pigeon; tests replace
/// [instance] with a fake. Not for app code: use `Loyaltte`.
abstract class LoyaltteSdkPlatform extends PlatformInterface {
  /// Creates the platform interface.
  LoyaltteSdkPlatform() : super(token: _token);

  static final Object _token = Object();
  static LoyaltteSdkPlatform _instance = PigeonLoyaltteSdk();

  /// The implementation in use.
  static LoyaltteSdkPlatform get instance => _instance;
  static set instance(LoyaltteSdkPlatform value) {
    PlatformInterface.verifyToken(value, _token);
    _instance = value;
  }

  /// Starts the native core.
  Future<void> init({
    required String publishableKey,
    required String baseUrl,
    required bool debug,
    String? iosAppGroup,
    String? iosKeychainAccessGroup,
  }) => throw UnimplementedError('init() has not been implemented.');

  /// The SDK's current state, optionally after re-reading the server's config.
  Future<LoyaltteStatus> status(bool refresh) => throw UnimplementedError();

  /// Signs a customer in with a signature made by the brand's server.
  Future<IdentifyResult> identify(String customerId, String signature, int timestamp) => throw UnimplementedError();

  /// Signs out.
  Future<void> signOut() => throw UnimplementedError();

  /// Queues an event.
  Future<void> track(String name, Map<String, Object?> properties) => throw UnimplementedError();

  /// Sends what is queued.
  Future<void> flush() => throw UnimplementedError();

  /// Registers a push token (or, on iOS with no token, asks the system for one).
  Future<void> registerPush(String? token, PushProvider provider, PushPermission? permission) => throw UnimplementedError();

  /// Removes this install from push.
  Future<void> unregisterPush() => throw UnimplementedError();

  /// Re-reads the notification permission.
  Future<void> refreshPushPermission() => throw UnimplementedError();

  /// Turns pushes to this install on or off.
  Future<void> setPushEnabled(bool enabled) => throw UnimplementedError();

  /// Reads Loyaltte's fields out of a push's data.
  Future<LoyaltteNotification?> parseNotification(Map<String, String> data) => throw UnimplementedError();

  /// Records a `delivered` or `dismissed` receipt.
  Future<LoyaltteNotification?> handleNotification(String kind, Map<String, String> data) => throw UnimplementedError();

  /// Records an `opened` receipt and returns the checked destination.
  Future<String?> handleNotificationOpen(Map<String, String> data, String? action) => throw UnimplementedError();

  /// One page of the inbox.
  Future<Inbox> getInbox(String? before) => throw UnimplementedError();

  /// Marks messages read (all when [ids] is null).
  Future<int> markRead(List<String>? ids) => throw UnimplementedError();

  /// Deletes messages (all when [ids] is null).
  Future<int> deleteMessages(List<String>? ids) => throw UnimplementedError();

  /// The member card.
  Future<Member> getMember() => throw UnimplementedError();

  /// Push state and channel consent.
  Future<Consent> consent() => throw UnimplementedError();

  /// Records the customer's choice per channel.
  Future<Consent> setChannelConsent(Map<String, bool> channels) => throw UnimplementedError();

  /// Opts out.
  Future<void> optOut() => throw UnimplementedError();

  /// Reverses [optOut].
  Future<void> optIn() => throw UnimplementedError();

  /// What the native listener or delegate reports.
  Stream<LoyaltteEvent> get events => throw UnimplementedError();
}
