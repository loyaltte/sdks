// The shared SDK contract (packages/sdk-spec/contract/scenarios) played through the Flutter plugin on a real emulator or
// simulator, against the contract mock and the stand-in brand server. Four scenarios apply to a bridge (the rest need the
// native cores' test hooks, a fake clock and a killable transport, and run in packages/sdk-android and packages/sdk-ios):
//
//   headers-on-every-request, sign-in-and-out, lost-reply-never-double-counts, offline-queue-delivers-once
//
//   node packages/sdk-spec/mock/server.mjs --port 4720 &
//   node packages/sdk-flutter/example/brand-server/server.mjs --port 4721 &
//   flutter test integration_test/contract_test.dart -d <device>
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:loyaltte_sdk/loyaltte_sdk.dart';

final _host = Platform.isAndroid ? '10.0.2.2' : '127.0.0.1';
final _mock = 'http://$_host:4720';
final _brand = 'http://$_host:4721';
const _key = 'lak_mock_publishable_key_0001';

Future<Object?> _http(String method, String url, [Object? body]) async {
  final client = HttpClient();
  try {
    final req = await client.openUrl(method, Uri.parse(url));
    if (body != null) {
      req.headers.contentType = ContentType.json;
      req.write(jsonEncode(body));
    }
    final text = await utf8.decoder.bind(await req.close()).join();
    return text.isEmpty ? null : jsonDecode(text);
  } finally {
    client.close();
  }
}

Future<void> _reset() async => _http('POST', '$_mock/__mock/reset');
Future<List<dynamic>> _events() async => ((await _http('GET', '$_mock/__mock/state')) as Map)['events'] as List;
Future<List<dynamic>> _requests() async => (await _http('GET', '$_mock/__mock/requests')) as List;
Future<void> _fail(Map<String, Object?> body) => _http('POST', '$_mock/__mock/fail', body);

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  setUpAll(() async {
    await Loyaltte.init(publishableKey: _key, baseUrl: _mock, debug: true);
    await Loyaltte.status(refresh: true); // config read and the install registered
  });
  setUp(() async {
    await Loyaltte.optIn();
    await _reset();
    await Loyaltte.status(refresh: true);
  });

  test('headers-on-every-request: the key and "<platform>/<version>" are sent on every call', () async {
    await Loyaltte.track('app_opened');
    await Loyaltte.flush();
    final requests = await _requests();
    expect(requests, isNotEmpty);
    final status = await Loyaltte.status();
    for (final r in requests) {
      expect(r['key'], _key);
      expect(r['sdk'], '${status.platform}/${status.sdkVersion}');
    }
  });

  test('sign-in-and-out: a signature from the brand server signs in; sign-out ends the session', () async {
    final install = await Loyaltte.installId();
    final signed = await _http('POST', '$_brand/loyaltte/sign-in', {'installId': install}) as Map;
    final r = await Loyaltte.identify(
      customerId: signed['customerId'] as String,
      signature: signed['signature'] as String,
      timestamp: signed['timestamp'] as int,
    );
    expect(r.signedIn, isTrue);
    expect((await Loyaltte.getMember()).pointsBalance, greaterThan(0));
    await Loyaltte.signOut();
    expect((await Loyaltte.status()).signedIn, isFalse);
    await expectLater(
      Loyaltte.getInbox(),
      throwsA(isA<LoyaltteException>().having((e) => e.code, 'code', LoyaltteErrorCode.notSignedIn)),
    );
  });

  test('a wrong signature is refused with the typed FORBIDDEN code', () async {
    final install = await Loyaltte.installId();
    final signed = await _http('POST', '$_brand/loyaltte/sign-in', {'installId': install}) as Map;
    await expectLater(
      Loyaltte.identify(customerId: signed['customerId'] as String, signature: 'a' * 64, timestamp: signed['timestamp'] as int),
      throwsA(isA<LoyaltteException>().having((e) => e.code, 'code', LoyaltteErrorCode.forbidden)),
    );
  });

  test('lost-reply-never-double-counts: the server stored the batch, the reply was lost, nothing is counted twice', () async {
    await _fail({'operationId': 'trackEvents', 'processFirst': true, 'mode': 'drop'});
    for (var i = 0; i < 5; i++) {
      await Loyaltte.track('app_opened', {'n': i});
    }
    await Loyaltte.flush();
    await Future<void>.delayed(const Duration(seconds: 3));
    await Loyaltte.flush();
    final events = await _events();
    expect(events.length, 5);
    expect(events.map((e) => e['id']).toSet().length, 5);
  });

  test('offline-queue-delivers-once: events tracked while the server fails are delivered once it recovers', () async {
    for (var i = 0; i < 2; i++) {
      await _fail({'operationId': 'trackEvents', 'status': 503});
    }
    for (var i = 0; i < 3; i++) {
      await Loyaltte.track('cart_added', {'n': i});
    }
    await Loyaltte.flush();
    await Future<void>.delayed(const Duration(seconds: 4));
    await Loyaltte.flush();
    final events = await _events();
    expect(events.length, 3);
    expect(events.map((e) => e['id']).toSet().length, 3);
  });

  test('opt-out really stops traffic: nothing is tracked or sent while opted out', () async {
    await Loyaltte.optOut();
    await _reset();
    await Loyaltte.track('should_not_be_sent');
    await Loyaltte.flush();
    expect(await _events(), isEmpty);
    expect((await Loyaltte.status()).optedOut, isTrue);
    await Loyaltte.optIn();
  });

  test('opt-out and push: a token handed over while opted out never turns pushes back on', () async {
    await Loyaltte.optOut();
    await _reset();
    await Loyaltte.registerPush(
      token: Platform.isAndroid ? 'fcm-token-example-0123456789' : 'ab' * 32,
      provider: Platform.isAndroid ? PushProvider.fcm : PushProvider.apns,
    );
    await Loyaltte.flush();
    await Future<void>.delayed(const Duration(seconds: 1));
    final state = await _http('GET', '$_mock/__mock/state') as Map;
    for (final d in state['devices'] as List) {
      expect((d as Map)['opted_out'], isTrue, reason: 'the server still sees this install as opted out');
    }
    expect(await _events(), isEmpty);
    await Loyaltte.optIn();
  });
}
