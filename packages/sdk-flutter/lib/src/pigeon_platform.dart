import 'package:flutter/services.dart';

import 'exceptions.dart';
import 'messages.g.dart' as wire;
import 'models.dart';
import 'platform_interface.dart';

DateTime? _date(String? iso) => iso == null ? null : DateTime.tryParse(iso);

Future<T> _guard<T>(Future<T> Function() call) async {
  try {
    return await call();
  } on PlatformException catch (e) {
    throw LoyaltteException.fromPlatform(e);
  }
}

/// The real implementation: Pigeon calls into the native Loyaltte cores.
class PigeonLoyaltteSdk extends LoyaltteSdkPlatform {
  /// Creates it; [api] is for tests.
  PigeonLoyaltteSdk({wire.LoyaltteHostApi? api}) : _api = api ?? wire.LoyaltteHostApi();

  final wire.LoyaltteHostApi _api;

  @override
  Future<void> init({
    required String publishableKey,
    required String baseUrl,
    required bool debug,
    String? iosAppGroup,
    String? iosKeychainAccessGroup,
  }) => _guard(() => _api.start(wire.WireConfig(
        publishableKey: publishableKey,
        baseUrl: baseUrl,
        debug: debug,
        iosAppGroup: iosAppGroup,
        iosKeychainAccessGroup: iosKeychainAccessGroup,
      )));

  @override
  Future<LoyaltteStatus> status(bool refresh) => _guard(() async {
        final s = await _api.status(refresh);
        return LoyaltteStatus(
          platform: s.platform,
          sdkVersion: s.sdkVersion,
          installId: s.installId,
          signedIn: s.signedIn,
          optedOut: s.optedOut,
          supported: s.supported,
          minSupportedVersion: s.minSupportedVersion,
          features: Map<String, bool>.from(s.features),
        );
      });

  @override
  Future<IdentifyResult> identify(String customerId, String signature, int timestamp) => _guard(() async {
        final r = await _api.identify(customerId, signature, timestamp);
        return IdentifyResult(signedIn: r.signedIn, firstName: r.firstName, sessionExpiresAt: _date(r.sessionExpiresAt));
      });

  @override
  Future<void> signOut() => _guard(_api.signOut);

  @override
  Future<void> track(String name, Map<String, Object?> properties) => _guard(() => _api.track(name, properties));

  @override
  Future<void> flush() => _guard(_api.flush);

  @override
  Future<void> registerPush(String? token, PushProvider provider, PushPermission? permission) =>
      _guard(() => _api.registerPush(token, provider.name, permission == null ? null : _permissionWire(permission)));

  static String _permissionWire(PushPermission p) => switch (p) {
        PushPermission.notDetermined => 'not_determined',
        _ => p.name,
      };

  @override
  Future<void> unregisterPush() => _guard(_api.unregisterPush);

  @override
  Future<void> refreshPushPermission() => _guard(_api.refreshPushPermission);

  @override
  Future<void> setPushEnabled(bool enabled) => _guard(() => _api.setPushEnabled(enabled));

  static LoyaltteNotification? _notification(wire.WireNotification? n) => n == null
      ? null
      : LoyaltteNotification(
          messageId: n.messageId,
          deepLink: n.deepLink,
          imageUrl: n.imageUrl,
          silent: n.silent,
          data: Map<String, String>.from(n.data),
          buttons: [for (final b in n.buttons) NotificationButton(id: b.id, label: b.label, deepLink: b.deepLink)],
        );

  @override
  Future<LoyaltteNotification?> parseNotification(Map<String, String> data) =>
      _guard(() async => _notification(await _api.parseNotification(data)));

  @override
  Future<LoyaltteNotification?> handleNotification(String kind, Map<String, String> data) =>
      _guard(() async => _notification(await _api.handleNotification(kind, data)));

  @override
  Future<String?> handleNotificationOpen(Map<String, String> data, String? action) =>
      _guard(() => _api.handleNotificationOpen(data, action));

  @override
  Future<Inbox> getInbox(String? before) => _guard(() async {
        final i = await _api.getInbox(before);
        return Inbox(
          unread: i.unread,
          more: i.more,
          nextPageCursor: i.nextPageCursor,
          messages: [
            for (final m in i.messages)
              InboxMessage(
                id: m.id,
                title: m.title,
                body: m.body,
                imageUrl: m.imageUrl,
                deepLink: m.deepLink,
                data: Map<String, Object?>.from(m.data),
                messageId: m.messageId,
                createdAt: _date(m.createdAt),
                read: m.read,
              ),
          ],
        );
      });

  @override
  Future<int> markRead(List<String>? ids) => _guard(() => _api.markRead(ids));

  @override
  Future<int> deleteMessages(List<String>? ids) => _guard(() => _api.deleteMessages(ids));

  static List<Map<String, Object?>> _records(List<Map<String, Object?>> l) =>
      [for (final m in l) Map<String, Object?>.from(m)];

  @override
  Future<Member> getMember() => _guard(() async {
        final m = await _api.getMember();
        return Member(
          firstName: m.firstName,
          pointsBalance: m.pointsBalance,
          pointsValue: m.pointsValue,
          currency: m.currency,
          pointsExpiringSoon: m.pointsExpiringSoon,
          tierName: m.tierName,
          memberCode: m.memberCode,
          qrPayload: m.qrPayload,
          qrExpiresAt: _date(m.qrExpiresAt),
          qrRefreshAfter: _date(m.qrRefreshAfter),
          rewards: _records(m.rewards),
          vouchers: _records(m.vouchers),
          sessionExpiresAt: _date(m.sessionExpiresAt),
        );
      });

  static Consent _consent(wire.WireConsent c) => Consent(
        pushOptedOut: c.pushOptedOut,
        pushReachable: c.pushReachable,
        channels: [for (final x in c.channels) ChannelConsent(channel: x.channel, subscribed: x.subscribed, status: x.status)],
      );

  @override
  Future<Consent> consent() => _guard(() async => _consent(await _api.consent()));

  @override
  Future<Consent> setChannelConsent(Map<String, bool> channels) =>
      _guard(() async => _consent(await _api.setChannelConsent(channels)));

  @override
  Future<void> optOut() => _guard(_api.optOut);

  @override
  Future<void> optIn() => _guard(_api.optIn);

  @override
  Stream<LoyaltteEvent> get events => wire.events().map(_event);

  static LoyaltteEvent _event(wire.WireEvent e) {
    switch (e.kind) {
      case 'error':
        final x = e.error!;
        return LoyaltteErrorEvent(LoyaltteException(
          LoyaltteErrorCode.fromWire(x.code),
          x.message,
          status: x.status,
          serverCode: x.serverCode,
          nativeCode: x.nativeCode,
        ));
      case 'paused':
        final reason = PausedReason.values.firstWhere((r) => r.name == e.reason, orElse: () => PausedReason.invalidKey);
        return LoyalttePausedEvent(reason, paused: e.paused ?? true);
      case 'sessionEnded':
        return const LoyaltteSessionEndedEvent();
      default:
        return LoyaltteUnsupportedVersionEvent(e.minSupportedVersion);
    }
  }
}
