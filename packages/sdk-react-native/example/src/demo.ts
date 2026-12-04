import { Platform } from 'react-native';
import {
  Loyaltte,
  LoyaltteError,
  type MemberCard,
} from '@loyaltte/sdk-react-native';

import { config } from './config';

/** One thing the example can do. The screen shows the log; scripts can ask for the same steps. */
export type Log = (line: string) => void;

const errorText = (e: unknown) =>
  e instanceof LoyaltteError
    ? `${e.code} (status ${e.status}${e.serverCode ? `, ${e.serverCode}` : ''}): ${e.message}`
    : String(e);

/** Asks YOUR server (here: example/server/brand-server.mjs) to sign the customer in. The app never holds the secret. */
async function signedByBrandServer() {
  const installId = await Loyaltte.getInstallId();
  const res = await fetch(`${config.brandServer}/sign`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ customerId: config.customerId, installId }),
  });
  if (!res.ok) throw new Error(`brand server said ${res.status}`);
  return (await res.json()) as {
    customerId: string;
    timestamp: number;
    signature: string;
  };
}

/** The mock's own view of what it received (mock only: a real Loyaltte API has no such endpoint). */
export async function serverCounts(): Promise<{
  events: number;
  receipts: number;
} | null> {
  try {
    const s = (await (
      await fetch(`${config.endpoint}/__mock/state`)
    ).json()) as { events: Record<string, unknown>; receipts: unknown[] };
    return {
      events: Object.keys(s.events ?? {}).length,
      receipts: (s.receipts ?? []).length,
    };
  } catch {
    return null;
  }
}

export const steps = {
  init(log: Log) {
    Loyaltte.init({
      appKey: config.appKey,
      endpoint: config.endpoint,
      debug: true,
    });
    const sub = Loyaltte.addListener({
      onError: e =>
        log(
          `listener: error ${e.code}${e.serverCode ? ` / ${e.serverCode}` : ''}`,
        ),
      onPaused: (reason, paused) =>
        log(`listener: ${reason} ${paused ? 'paused' : 'resumed'}`),
      onSessionEnded: () => log('listener: session ended, sign in again'),
      onUnsupportedVersion: min =>
        log(`listener: this SDK is older than ${min}`),
    });
    log('init ok');
    return sub;
  },
  async status(log: Log) {
    const s = await Loyaltte.getStatus();
    log(
      `status: engine=${s.engine} core=${s.sdkVersion} signedIn=${s.signedIn} optedOut=${s.optedOut}`,
    );
    log(`install ${s.installId}`);
    return s;
  },
  async track(log: Log, count = 1) {
    for (let i = 0; i < count; i++)
      Loyaltte.track('product_viewed', {
        sku: `K-${1000 + i}`,
        price: 499 + i,
      });
    log(`tracked ${count} product_viewed (queued on the phone)`);
  },
  async flush(log: Log) {
    await Loyaltte.flush();
    const c = await serverCounts();
    log(
      `flush done; server has ${c ? `${c.events} events` : 'no answer (offline)'}`,
    );
    return c;
  },
  async push(log: Log) {
    // a made-up token the mock accepts: iOS wants the APNs token's hex text, Android takes the FCM token as is
    const token =
      Platform.OS === 'ios'
        ? 'ab'.repeat(32)
        : 'fake-fcm-token-for-the-mock-0001-abcdef0123456789';
    const r = await Loyaltte.registerPush(token, { permission: 'granted' });
    log(`registerPush: reachable=${r.reachable} linked=${r.linked}`);
  },
  async identify(log: Log) {
    try {
      const signed = await signedByBrandServer();
      const r = await Loyaltte.identify(signed);
      log(`identify: ${r.status}${r.firstName ? ` (${r.firstName})` : ''}`);
    } catch (e) {
      log(`identify failed: ${errorText(e)}`);
    }
  },
  async badIdentify(log: Log) {
    try {
      const signed = await signedByBrandServer();
      await Loyaltte.identify({ ...signed, signature: '0'.repeat(64) });
      log('identify with a bad signature was accepted?!');
    } catch (e) {
      log(`bad signature refused: ${errorText(e)}`);
    }
  },
  async inbox(log: Log) {
    try {
      const box = await Loyaltte.getInbox();
      log(`inbox: ${box.messages.length} messages, ${box.unread} unread`);
      return box;
    } catch (e) {
      log(`inbox failed: ${errorText(e)}`);
    }
  },
  async member(log: Log): Promise<MemberCard | undefined> {
    try {
      const m = await Loyaltte.getMember();
      log(
        `member: ${m.firstName ?? ''} ${m.pointsBalance} pts, tier ${m.tierName ?? '-'}, code ${m.memberCode ?? '-'}`,
      );
      return m;
    } catch (e) {
      log(`member failed: ${errorText(e)}`);
    }
  },
  async receipts(log: Log) {
    const push = {
      lyt_mid: 'mockmsg000001',
      lyt_link: 'https://example.com/offer',
    };
    await Loyaltte.handleNotificationReceived(push);
    const opened = await Loyaltte.handleNotificationOpen(push);
    log(`push receipts sent; tap goes to ${opened?.deepLink ?? 'nowhere'}`);
  },
  async optOut(log: Log) {
    await Loyaltte.optOut();
    Loyaltte.track('should_not_be_collected');
    log('opted out: no events, no pushes');
  },
  async optIn(log: Log) {
    await Loyaltte.optIn();
    log('opted in again');
  },
  async signOut(log: Log) {
    await Loyaltte.signOut();
    log('signed out');
  },
};
