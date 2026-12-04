import { Platform } from 'react-native';

declare const __DEV__: boolean;

/**
 * Where the example points. By default: the contract mock (`npm run mock`, port 4710) and the example brand server
 * (`npm run brand-server`, port 4741), reached from the emulator (10.0.2.2) or the simulator (localhost).
 *
 * To use your own account instead, make `loyaltte.local.json` next to package.json (it is git-ignored):
 *   { "appKey": "lak_…", "endpoint": "https://api.loyaltte.com", "brandServer": "https://your-server.example" }
 * Only the publishable key (lak_…) belongs here. The identify secret lives on your server.
 */
type Local = {
  appKey?: string;
  endpoint?: string;
  brandServer?: string;
  driver?: boolean;
};

let local: Local = {};
try {
  local = require('../loyaltte.local.json') as Local;
} catch {
  // no local file: the mock defaults below
}

const host = Platform.OS === 'android' ? '10.0.2.2' : 'localhost';

export const config = {
  // the mock's made-up publishable key: it only works against the mock server
  appKey: local.appKey ?? 'lak_mock_publishable_key_0001',
  endpoint: local.endpoint ?? `http://${host}:4710`,
  brandServer: local.brandServer ?? `http://${host}:4741`,
  /** The mock's member (Asha Verma), who the example signs in. */
  customerId: '9876500001',
  /** Lets scripts/drive.mjs press the buttons from outside (mock setups only). */
  driver: local.driver ?? __DEV__,
};
