// Example app for loyaltte_sdk. Real calls against the contract mock (node packages/sdk-spec/mock/server.mjs --port 4720)
// and the stand-in brand server (node example/brand-server/server.mjs --port 4721), which is the only holder of the
// identify secret. Nothing secret is in this app.
import 'dart:convert';
import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:loyaltte_sdk/loyaltte_sdk.dart';

// The emulator reaches your computer at 10.0.2.2, the iOS simulator at 127.0.0.1.
final _host = Platform.isAndroid ? '10.0.2.2' : '127.0.0.1';
final _baseUrl = const String.fromEnvironment('LOYALTTE_BASE_URL', defaultValue: '').ifEmpty('http://$_host:4720');
final _brandUrl = const String.fromEnvironment('BRAND_SERVER_URL', defaultValue: '').ifEmpty('http://$_host:4721');
// The contract mock's published publishable key (lak_ keys are safe to ship in an app).
const _key = String.fromEnvironment('LOYALTTE_KEY', defaultValue: 'lak_mock_publishable_key_0001');

// Optional, for screenshots and demos without tapping: --dart-define=DEMO=autoplay runs the whole flow;
// DEMO=offline tracks three events, waits 15 seconds (start the mock meanwhile), then flushes and checks the server.
const _demo = String.fromEnvironment('DEMO', defaultValue: '');

extension on String {
  String ifEmpty(String other) => isEmpty ? other : this;
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const ExampleApp());
}

class ExampleApp extends StatelessWidget {
  const ExampleApp({super.key});

  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'Loyaltte SDK',
        debugShowCheckedModeBanner: false,
        theme: ThemeData(colorSchemeSeed: const Color(0xFF1F5EFF), useMaterial3: true),
        home: const Home(),
      );
}

class Home extends StatefulWidget {
  const Home({super.key});

  @override
  State<Home> createState() => _HomeState();
}

class _HomeState extends State<Home> {
  final _log = <String>[];
  LoyaltteStatus? _status;
  Inbox? _inbox;
  Member? _member;
  int _tracked = 0;
  String? _server;
  bool _started = false;
  final _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    Loyaltte.events.listen((e) => _add(switch (e) {
          LoyaltteErrorEvent(:final error) => 'event: ${error.code.wire}',
          LoyalttePausedEvent(:final reason, :final paused) => 'event: ${reason.name} ${paused ? 'paused' : 'resumed'}',
          LoyaltteSessionEndedEvent() => 'event: session ended',
          LoyaltteUnsupportedVersionEvent() => 'event: SDK version unsupported',
        }));
    _start();
  }

  void _add(String line) {
    if (!mounted) return;
    setState(() => _log.insert(0, line));
  }

  Future<T?> _run<T>(String label, Future<T> Function() call) async {
    try {
      final r = await call();
      _add('$label: ok');
      return r;
    } on LoyaltteException catch (e) {
      _add('$label: ${e.code.wire}');
    } catch (e) {
      _add('$label: ${e.runtimeType}');
    }
    return null;
  }

  Future<void> _start() async {
    await _run('init', () => Loyaltte.init(publishableKey: _key, baseUrl: _baseUrl, debug: true));
    final s = await _run('status', Loyaltte.status);
    setState(() {
      _started = s != null;
      _status = s;
    });
    if (_demo == 'autoplay') {
      await _track();
      await _track();
      await _signIn();
      await _loadInbox();
      await _loadMember();
      await _run('flush', Loyaltte.flush);
      await _checkServer();
      await Future<void>.delayed(const Duration(milliseconds: 400));
      if (_scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
    } else if (_demo == 'offline') {
      await _checkServer();
      for (var i = 0; i < 3; i++) {
        await _track();
      }
      await _checkServer();
      await Future<void>.delayed(const Duration(seconds: 15));
      await _run('flush', Loyaltte.flush);
      await _checkServer();
    }
  }

  Future<void> _refreshStatus() async {
    final s = await Loyaltte.status();
    setState(() => _status = s);
  }

  Future<void> _track() async {
    _tracked += 1;
    await _run('track #$_tracked', () => Loyaltte.track('product_viewed', {'sku': 'K-$_tracked', 'price': 499}));
  }

  Future<void> _signIn() async {
    await _run('sign in', () async {
      final install = await Loyaltte.installId();
      // Your server signs; the app only forwards the three values.
      final client = HttpClient();
      try {
        final req = await client.postUrl(Uri.parse('$_brandUrl/loyaltte/sign-in'));
        req.headers.contentType = ContentType.json;
        req.write(jsonEncode({'installId': install}));
        final res = await req.close();
        final body = jsonDecode(await utf8.decoder.bind(res).join()) as Map<String, dynamic>;
        final r = await Loyaltte.identify(
          customerId: body['customerId'] as String,
          signature: body['signature'] as String,
          timestamp: body['timestamp'] as int,
        );
        _add(r.signedIn ? 'signed in as ${r.firstName ?? 'member'}' : 'not in the programme');
      } finally {
        client.close();
      }
    });
    await _refreshStatus();
  }

  Future<void> _signOut() async {
    await _run('sign out', Loyaltte.signOut);
    setState(() {
      _inbox = null;
      _member = null;
    });
    await _refreshStatus();
  }

  Future<void> _loadInbox() async {
    final i = await _run('inbox', Loyaltte.getInbox);
    if (i != null) setState(() => _inbox = i);
  }

  Future<void> _loadMember() async {
    final m = await _run('member card', Loyaltte.getMember);
    if (m != null) setState(() => _member = m);
  }

  Future<void> _toggleOptOut() async {
    final out = _status?.optedOut ?? false;
    await _run(out ? 'opt in' : 'opt out', out ? Loyaltte.optIn : Loyaltte.optOut);
    await _refreshStatus();
  }

  // Mock-only: how many events the mock server has stored, to show the offline queue draining.
  Future<void> _checkServer() async {
    final client = HttpClient();
    try {
      final req = await client.getUrl(Uri.parse('$_baseUrl/__mock/state'));
      final res = await req.close();
      final state = jsonDecode(await utf8.decoder.bind(res).join()) as Map<String, dynamic>;
      setState(() => _server = '${(state['events'] as List).length} events stored on the server');
    } catch (_) {
      setState(() => _server = 'server unreachable (offline)');
    } finally {
      client.close();
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = _status;
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Loyaltte SDK')),
      body: ListView(
        controller: _scroll,
        padding: const EdgeInsets.all(16),
        children: [
          _Section(
            title: 'This install',
            child: Wrap(spacing: 8, runSpacing: 4, children: [
              _Chip(_started ? 'started' : 'not started'),
              _Chip(s?.platform ?? '-'),
              _Chip('core ${s?.sdkVersion ?? '-'}'),
              _Chip(s?.signedIn == true ? 'signed in' : 'anonymous'),
              if (s?.optedOut == true) const _Chip('opted out'),
            ]),
          ),
          _Section(
            title: '1. Events and the offline queue',
            note: 'Stop the mock server, track a few events, start it again: the queue flushes and each event arrives once.',
            child: Wrap(spacing: 8, children: [
              FilledButton(onPressed: _track, child: const Text('Track event')),
              OutlinedButton(onPressed: () => _run('flush', Loyaltte.flush), child: const Text('Flush')),
              OutlinedButton(onPressed: _checkServer, child: const Text('Check server')),
              if (_server != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_server!)),
            ]),
          ),
          _Section(
            title: '2. Sign in (your server signs)',
            child: Wrap(spacing: 8, children: [
              FilledButton(onPressed: _signIn, child: const Text('Sign in')),
              OutlinedButton(onPressed: _signOut, child: const Text('Sign out')),
            ]),
          ),
          _Section(
            title: '3. Inbox',
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              OutlinedButton(onPressed: _loadInbox, child: const Text('Load inbox')),
              if (_inbox != null) ...[
                const SizedBox(height: 8),
                Text('${_inbox!.unread} unread', style: theme.textTheme.labelLarge),
                for (final m in _inbox!.messages)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    dense: true,
                    leading: Icon(m.read ? Icons.drafts_outlined : Icons.mark_email_unread_outlined),
                    title: Text(m.title),
                    subtitle: Text(m.body),
                  ),
              ],
            ]),
          ),
          _Section(
            title: '4. Member card',
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              OutlinedButton(onPressed: _loadMember, child: const Text('Load member card')),
              if (_member != null) ...[
                const SizedBox(height: 8),
                Text('${_member!.firstName ?? 'Member'} - ${_member!.tierName ?? 'no tier'}', style: theme.textTheme.titleMedium),
                Text('${_member!.pointsBalance} points (${_member!.currency} ${_member!.pointsValue ?? '-'})'),
                SelectableText('Code ${_member!.memberCode ?? '-'}'),
              ],
            ]),
          ),
          _Section(
            title: '5. Opt out',
            note: 'Stops pushes and event collection on this install, and empties the queue.',
            child: OutlinedButton(onPressed: _toggleOptOut, child: Text(s?.optedOut == true ? 'Opt back in' : 'Opt out')),
          ),
          _Section(
            title: 'Activity',
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (_log.isEmpty) const Text('Nothing yet.'),
              for (final l in _log.take(12)) Text(l, style: theme.textTheme.bodySmall),
            ]),
          ),
        ],
      ),
    );
  }
}

class _Section extends StatelessWidget {
  const _Section({required this.title, required this.child, this.note});
  final String title;
  final String? note;
  final Widget child;

  @override
  Widget build(BuildContext context) => Card(
        margin: const EdgeInsets.only(bottom: 12),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title, style: Theme.of(context).textTheme.titleSmall),
            if (note != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text(note!, style: Theme.of(context).textTheme.bodySmall)),
            const SizedBox(height: 12),
            child,
          ]),
        ),
      );
}

class _Chip extends StatelessWidget {
  const _Chip(this.label);
  final String label;

  @override
  Widget build(BuildContext context) => Chip(label: Text(label), visualDensity: VisualDensity.compact);
}
