import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Loyaltte } from '@loyaltte/sdk-react-native';

import { config } from './src/config';
import { serverCounts, steps } from './src/demo';

type Command = { name?: string; args?: { count?: number } };

export default function App() {
  return (
    <SafeAreaProvider>
      <Screen />
    </SafeAreaProvider>
  );
}

// every line the example logged, in order, so a driver script can read what a step printed
const allLines: string[] = [];

function Screen() {
  const [lines, setLines] = useState<string[]>([]);
  const [status, setStatus] = useState('starting…');
  const [counts, setCounts] = useState<string>('–');
  const started = useRef(false);
  const log = useCallback((line: string) => {
    allLines.push(line);
    setLines(l => [...l.slice(-60), line]);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const s = await Loyaltte.getStatus();
      setStatus(
        `${s.engine} · ${s.sdkVersion} · ${s.signedIn ? 'signed in' : 'signed out'}${s.optedOut ? ' · opted out' : ''}`,
      );
    } catch {
      setStatus('not started');
    }
    const c = await serverCounts();
    setCounts(
      c ? `${c.events} events · ${c.receipts} receipts` : 'unreachable',
    );
  }, []);

  const run = useCallback(
    async (name: string, count?: number) => {
      const action = (
        steps as Record<
          string,
          (l: typeof log, n?: number) => Promise<unknown> | unknown
        >
      )[name];
      if (!action) return log(`unknown step ${name}`);
      try {
        await action(log, count);
      } catch (e) {
        log(`${name} failed: ${String(e)}`);
      }
      void refresh();
    },
    [log, refresh],
  );

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    try {
      steps.init(log);
    } catch (e) {
      log(`init failed: ${String(e)}`);
    }
    void refresh();
  }, [log, refresh]);

  // Lets scripts/drive.mjs press the buttons from outside (the same on Android and iOS).
  useEffect(() => {
    if (!config.driver) return;
    let stop = false;
    (async () => {
      while (!stop) {
        try {
          const cmd = (await (
            await fetch(
              `${config.brandServer}/demo/next?platform=${Platform.OS}`,
            )
          ).json()) as Command;
          if (cmd.name) {
            const before = allLines.length;
            await run(cmd.name, cmd.args?.count);
            await fetch(`${config.brandServer}/demo/result`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                name: cmd.name,
                platform: Platform.OS,
                at: Date.now(),
                lines: allLines.slice(before),
              }),
            });
          }
        } catch {
          // brand server not running: the buttons still work
        }
        await new Promise<void>(r => setTimeout(() => r(), 700));
      }
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  const Button = ({
    label,
    step,
    count,
  }: {
    label: string;
    step: string;
    count?: number;
  }) => (
    <Pressable
      accessibilityRole="button"
      testID={`btn-${step}`}
      style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
      onPress={() => run(step, count)}
    >
      <Text style={styles.btnText}>{label}</Text>
    </Pressable>
  );

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <StatusBar barStyle="dark-content" />
      <View style={styles.header}>
        <Text style={styles.title}>Loyaltte · React Native</Text>
        <Text style={styles.sub}>
          {Platform.OS === 'ios' ? 'iOS' : 'Android'} · {status}
        </Text>
        <Text style={styles.sub}>
          {config.endpoint} → {counts}
        </Text>
      </View>
      <View style={styles.grid}>
        <Button label="Track" step="track" />
        <Button label="Track ×5" step="track" count={5} />
        <Button label="Flush" step="flush" />
        <Button label="Push token" step="push" />
        <Button label="Sign in" step="identify" />
        <Button label="Bad signature" step="badIdentify" />
        <Button label="Inbox" step="inbox" />
        <Button label="Member card" step="member" />
        <Button label="Push receipts" step="receipts" />
        <Button label="Opt out" step="optOut" />
        <Button label="Opt in" step="optIn" />
        <Button label="Sign out" step="signOut" />
      </View>
      <ScrollView style={styles.log} contentContainerStyle={{ padding: 12 }}>
        {lines.map((l, i) => (
          <Text key={i} style={styles.line}>
            {l}
          </Text>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#faf7f2' },
  header: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 },
  title: { fontSize: 22, fontWeight: '700', color: '#1f1a17' },
  sub: { fontSize: 12, color: '#6b625b', marginTop: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 10 },
  btn: {
    backgroundColor: '#7c3aed',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    margin: 4,
  },
  btnPressed: { opacity: 0.7 },
  btnText: { color: 'white', fontWeight: '600', fontSize: 13 },
  log: { flex: 1, margin: 12, backgroundColor: '#1f1a17', borderRadius: 12 },
  line: {
    color: '#f5efe6',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 11,
    marginBottom: 3,
  },
});
