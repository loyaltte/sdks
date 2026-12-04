// Runs the React Native samples (samples/react-native) against the SDK mock server. Started by check-samples.mjs:
//   node --experimental-transform-types scripts/lib/run-rn.mts <mock base url>
import { Loyaltte } from "../../../sdk-react-native/src/index.ts";
import { onToken, onPushReceived, onPushTapped } from "../../samples/react-native/Push.ts";
import { showInbox, showMemberCard, privacy } from "../../samples/react-native/MemberAndInbox.ts";
import { signCustomerIn, signCustomerOut } from "../../samples/react-native/SignIn.ts";
import { onProductViewed, startLoyaltte } from "../../samples/react-native/Start.ts";
import { signLoyaltteIdentity } from "../../samples/server/node/sign.mjs";

// Node has no native module: a development build falls back to the frozen JavaScript engine, which speaks the same protocol.
// (The native engine is covered by the bridge's own tests and the example app; this proves the samples against the contract.)
(globalThis as { __DEV__?: boolean }).__DEV__ = true;
console.warn = () => undefined;

const base = process.argv[2]!;
const { MOCK_KEY, IDENTIFY_SECRET, CUSTOMER } = process.env as Record<string, string>;
const realFetch = globalThis.fetch;
// the samples name production and a placeholder key: send both to the mock
globalThis.fetch = ((url: string, init: RequestInit = {}) =>
  realFetch(String(url).replace("https://api.loyaltte.com", base), {
    ...init,
    body: typeof init.body === "string" ? init.body.replaceAll("lak_…", MOCK_KEY) : init.body,
  })) as typeof fetch;

const fail = (m: string) => {
  console.error(m);
  process.exit(1);
};
const check = (c: unknown, m: string) => c || fail(`FAILED: ${m}`);

// inside React Native the platform comes from Platform.OS; here there is none
const init = Loyaltte.init.bind(Loyaltte);
Loyaltte.init = (config) => init({ platform: "android", ...config });

startLoyaltte();
onProductViewed();
await Loyaltte.flush();
await onToken("fcm-token-for-the-mock-0001");

// the signature covers the install, like every other platform: the server sample makes it
const ok = await signCustomerIn(async (installId) => signLoyaltteIdentity(IDENTIFY_SECRET, CUSTOMER, installId));
check(ok, "signCustomerIn signs the member in");
// a stranger is not a member
const stranger = signLoyaltteIdentity(IDENTIFY_SECRET, "0000000000", await Loyaltte.getInstallId());
check((await Loyaltte.identify(stranger)).status === "not_member", "an unknown customer is not_member");
check(
  (await signCustomerIn(async (id) => ({ ...signLoyaltteIdentity(IDENTIFY_SECRET, CUSTOMER, id), signature: "0".repeat(64) }))) === false,
  "a wrong signature is refused",
);
await signCustomerIn(async (id) => signLoyaltteIdentity(IDENTIFY_SECRET, CUSTOMER, id));
await showMemberCard();
await showInbox();
const push = { lyt_mid: "mockmsg000001", lyt_link: "https://example.com/x" };
await onPushReceived(push);
await onPushTapped(push);
await privacy();
await signCustomerOut();

const state = (await (await realFetch(`${base}/__mock/state`)).json()) as { events: Record<string, { name?: string; type?: string }> };
const names = Object.values(state.events).map((e) => e.name ?? e.type);
check(names.includes("product_viewed"), "the product_viewed event reached the mock");
console.log("react-native samples ok");
process.exit(0);
