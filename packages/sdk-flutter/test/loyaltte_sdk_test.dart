import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:loyaltte_sdk/loyaltte_sdk.dart';
import 'package:loyaltte_sdk/src/messages.g.dart' as wire;
import 'package:loyaltte_sdk/src/pigeon_platform.dart';
import 'package:loyaltte_sdk/src/platform_interface.dart';

/// A platform interface that records calls and answers from canned values.
class FakePlatform extends LoyaltteSdkPlatform {
  final calls = <String>[];
  final controller = StreamController<LoyaltteEvent>.broadcast();
  Object? failWith;

  T _do<T>(String call, T value) {
    calls.add(call);
    final f = failWith;
    if (f != null) throw f;
    return value;
  }

  @override
  Future<void> init({required String publishableKey, required String baseUrl, required bool debug, String? iosAppGroup, String? iosKeychainAccessGroup}) async =>
      _do('init $publishableKey $baseUrl', null);
  @override
  Future<LoyaltteStatus> status(bool refresh) async => _do(
      'status $refresh',
      const LoyaltteStatus(platform: 'android', sdkVersion: '0.1.1', installId: 'inst_1', signedIn: false, optedOut: false, features: {'events': true}));
  @override
  Future<IdentifyResult> identify(String customerId, String signature, int timestamp) async =>
      _do('identify $customerId $signature $timestamp', const IdentifyResult(signedIn: true, firstName: 'Asha'));
  @override
  Future<void> track(String name, Map<String, Object?> properties) async => _do('track $name $properties', null);
  @override
  Future<void> registerPush(String? token, PushProvider provider, PushPermission? permission) async =>
      _do('registerPush $token ${provider.name} ${permission?.name}', null);
  @override
  Future<String?> handleNotificationOpen(Map<String, String> data, String? action) async => _do('open $data $action', 'https://x.test');
  @override
  Future<void> optOut() async => _do('optOut', null);
  @override
  Future<Consent> setChannelConsent(Map<String, bool> channels) async => _do('consent $channels', const Consent(channels: []));
  @override
  Stream<LoyaltteEvent> get events => controller.stream;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late FakePlatform fake;
  setUp(() {
    fake = FakePlatform();
    LoyaltteSdkPlatform.instance = fake;
  });

  group('init', () {
    test('passes a publishable key through', () async {
      await Loyaltte.init(publishableKey: 'lak_abc12345', baseUrl: 'https://api.example.test');
      expect(fake.calls.single, 'init lak_abc12345 https://api.example.test');
    });

    test('refuses a secret key before it crosses the bridge', () {
      for (final k in ['lyt_live_abcdef12', 'lyt_test_abcdef12', 'lps_abcdef12', 'nope']) {
        expect(
          () => Loyaltte.init(publishableKey: k),
          throwsA(isA<LoyaltteException>().having((e) => e.code, 'code', LoyaltteErrorCode.invalidConfiguration)),
        );
      }
      expect(fake.calls, isEmpty);
    });
  });

  test('identify forwards the three values the server signed and nothing else', () async {
    final r = await Loyaltte.identify(customerId: 'c1', signature: 'sig', timestamp: 1794000000);
    expect(r.signedIn, isTrue);
    expect(fake.calls.single, 'identify c1 sig 1794000000');
  });

  test('identify with an empty customer id fails without a call', () {
    expect(() => Loyaltte.identify(customerId: '', signature: 's', timestamp: 1), throwsA(isA<LoyaltteException>()));
    expect(fake.calls, isEmpty);
  });

  test('track passes properties; push data values are stringified', () async {
    await Loyaltte.track('product_viewed', {'sku': 'K-1'});
    final link = await Loyaltte.handleNotificationOpen({'lyt_mid': 'm1', 'n': 3, 'skip': null}, action: 'b1');
    expect(link, 'https://x.test');
    expect(fake.calls, ['track product_viewed {sku: K-1}', 'open {lyt_mid: m1, n: 3} b1']);
  });

  test('registerPush defaults to fcm and consent uses channel names', () async {
    await Loyaltte.registerPush(token: 't');
    await Loyaltte.setChannelConsent({ConsentChannel.sms: false});
    expect(fake.calls, ['registerPush t fcm null', 'consent {sms: false}']);
  });

  test('events arrive as a typed stream', () async {
    final seen = <LoyaltteEvent>[];
    final sub = Loyaltte.events.listen(seen.add);
    fake.controller.add(const LoyaltteSessionEndedEvent());
    fake.controller.add(const LoyalttePausedEvent(PausedReason.optedOut, paused: true));
    await Future<void>.delayed(Duration.zero);
    await sub.cancel();
    expect(seen[0], isA<LoyaltteSessionEndedEvent>());
    expect((seen[1] as LoyalttePausedEvent).reason, PausedReason.optedOut);
  });

  group('typed exceptions', () {
    test('a platform error keeps the native code, status and server code', () {
      final e = LoyaltteException.fromPlatform(PlatformException(
        code: 'FORBIDDEN',
        message: 'bad',
        details: {'nativeCode': 'FORBIDDEN', 'status': 403, 'serverCode': 'FORBIDDEN'},
      ));
      expect(e.code, LoyaltteErrorCode.forbidden);
      expect(e.status, 403);
      expect(e.serverCode, 'FORBIDDEN');
      expect(e.nativeCode, 'FORBIDDEN');
    });

    test('an unknown code is unknown, not a crash', () {
      expect(LoyaltteErrorCode.fromWire('SOMETHING_NEW'), LoyaltteErrorCode.unknown);
    });

    test('every wire name round-trips', () {
      for (final c in LoyaltteErrorCode.values) {
        expect(LoyaltteErrorCode.fromWire(c.wire), c);
      }
    });
  });

  group('pigeon platform', () {
    test('a PlatformException from the host becomes a LoyaltteException', () async {
      const channel = BasicMessageChannel<Object?>('dev.flutter.pigeon.loyaltte_sdk.LoyaltteHostApi.optOut', wire.LoyaltteHostApi.pigeonChannelCodec);
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockDecodedMessageHandler<Object?>(
        channel,
        (_) async => ['SESSION_ENDED', 'ended', {'nativeCode': 'SESSION_ENDED'}],
      );
      addTearDown(() => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockDecodedMessageHandler<Object?>(channel, null));
      expect(
        PigeonLoyaltteSdk().optOut(),
        throwsA(isA<LoyaltteException>().having((e) => e.code, 'code', LoyaltteErrorCode.sessionEnded)),
      );
    });
  });
}
