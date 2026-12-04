#!/usr/bin/env node
// Drives the example app end to end, the same way on the Android emulator and the iOS simulator, and checks what the
// contract mock received. Needs the app running with its debug build (it polls the brand server for commands).
//
//   node scripts/drive.mjs --platform android --serial emulator-5560 --shots ./shots
//   node scripts/drive.mjs --platform ios --udid <simulator udid> --shots ./shots
//
// It starts the mock (port 4710) and the brand server (4741) itself unless they are already listening. The run:
//   init -> track -> flush -> push token -> bad signature refused -> identify -> inbox -> member card -> push receipts
//   -> OFFLINE: the mock goes away, track x5 (kept on the phone), the mock comes back, flush -> delivered exactly once
//   -> opt out (nothing collected) -> opt in -> sign out
// Exit code 0 only if every check passes.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const platform = arg("platform", "android");
const shots = arg("shots", join(HERE, "..", "shots"));
const MOCK = "http://127.0.0.1:4710";
const BRAND = "http://127.0.0.1:4741";
mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (url) => (await fetch(url)).json();
const post = async (url, body = {}) => (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
const up = async (url) => fetch(url).then(() => true, () => false);

let mockProc = null;
async function startMock() {
  mockProc = spawn(process.execPath, [join(HERE, "..", "..", "..", "sdk-spec", "mock", "server.mjs"), "--port", "4710"], { stdio: "ignore" });
  for (let i = 0; i < 50 && !(await up(`${MOCK}/__mock/state`)); i++) await sleep(100);
}
const stopMock = async () => {
  mockProc?.kill();
  mockProc = null;
  for (let i = 0; i < 50 && (await up(`${MOCK}/__mock/state`)); i++) await sleep(100);
};

function shot(name) {
  const file = join(shots, `${platform}-${name}.png`);
  if (platform === "android") {
    const serial = arg("serial");
    const out = execFileSync("adb", [...(serial ? ["-s", serial] : []), "exec-out", "screencap", "-p"], { maxBuffer: 1 << 26 });
    execFileSync("tee", [file], { input: out, stdio: ["pipe", "ignore", "inherit"] });
  } else {
    execFileSync("xcrun", ["simctl", "io", arg("udid", "booted"), "screenshot", "--type=png", file], { stdio: "ignore" });
  }
  console.log(`   screenshot ${file}`);
}

async function step(name, args) {
  const before = (await get(`${BRAND}/demo/results?platform=${platform}`)).length;
  await post(`${BRAND}/demo/command`, { name, args, platform });
  for (let i = 0; i < 300; i++) {
    const results = await get(`${BRAND}/demo/results?platform=${platform}`);
    if (results.length > before) return results[results.length - 1];
    await sleep(200);
  }
  throw new Error(`the app did not answer "${name}" (is the debug build running, and can it reach ${BRAND}?)`);
}

const state = () => get(`${MOCK}/__mock/state`);
const list = (x) => (Array.isArray(x) ? x : Object.values(x ?? {}));
const eventsOf = (s) => list(s.events);
const failures = [];
const check = (ok, what, detail = "") => {
  console.log(`${ok ? " ok " : "FAIL"}  ${what}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures.push(what);
};

let brandProc = null;
if (!(await up(`${BRAND}/demo/results`))) {
  brandProc = spawn(process.execPath, [join(HERE, "..", "server", "brand-server.mjs")], { stdio: "ignore" });
  for (let i = 0; i < 50 && !(await up(`${BRAND}/demo/results`)); i++) await sleep(100);
}
if (await up(`${MOCK}/__mock/state`)) {
  console.error("A server is already listening on :4710. Stop it: this script starts and stops its own mock (to take it offline).");
  process.exit(2);
}
await startMock();
await post(`${BRAND}/demo/reset`);

try {
  console.log(`== ${platform}`);
  let r = await step("status");
  check(r.lines.some((l) => /engine=native/.test(l)), "runs the NATIVE engine", r.lines.find((l) => /core=/.test(l)));
  shot("01-started");

  await step("track", { count: 1 });
  r = await step("flush");
  let s = await state();
  check(eventsOf(s).filter((e) => (e.name ?? e.type) === "product_viewed").length === 1, "track + flush: the mock received the event once");

  r = await step("push");
  s = await state();
  const device = list(s.devices)[0];
  check(r.lines.some((l) => /registerPush: reachable=/.test(l)) && list(s.devices).length === 1 && Boolean(device?.token ?? device?.push_token ?? device?.provider), "push token: registered at the mock", r.lines.join(" | "));

  r = await step("badIdentify");
  check(r.lines.some((l) => /FORBIDDEN/.test(l)), "a bad signature is refused (FORBIDDEN)", r.lines.join(" | "));

  r = await step("identify");
  check(r.lines.some((l) => /signed_in/.test(l)), "identify: signed in with a signature made by the brand server", r.lines.join(" | "));
  s = await state();
  check(s.sessions === 1 || list(s.sessions).length === 1, "identify: the mock holds one session");

  r = await step("inbox");
  check(r.lines.some((l) => /2 messages, 1 unread/.test(l)), "inbox: 2 messages, 1 unread", r.lines.join(" | "));
  r = await step("member");
  check(r.lines.some((l) => /1240 pts/.test(l) && /Gold/.test(l)), "member card: Asha, 1240 points, Gold", r.lines.join(" | "));
  shot("02-signed-in");

  await step("receipts");
  s = await state();
  check(list(s.receipts).length >= 2, "push receipts: delivered and opened reached the mock", `${list(s.receipts).length}`);

  // ---- the offline queue: the phone keeps events while the server is away and delivers them once it is back ----
  const baseline = eventsOf(await state()).length;
  await stopMock(); // the mock's memory goes with it: from here on it counts only what the phone delivers after the restart
  await step("track", { count: 5 }); // no flush while the server is away: on iOS flush() waits for the core's retries
  await sleep(1500);
  shot("03-offline-queued");
  check(!(await up(`${MOCK}/__mock/state`)), "offline: the server is unreachable while the events are tracked");
  await startMock();
  await step("flush");
  // the core's own retry/flush also delivers: give it a moment
  for (let i = 0; i < 400 && eventsOf(await state()).length < 5; i++) await sleep(250);
  const delivered = eventsOf(await state());
  const ids = new Set(delivered.map((e) => e.id ?? e.event_id));
  check(delivered.length === 5, "offline queue: the 5 events tracked offline arrived after reconnect", `${delivered.length} (before restart the mock had ${baseline})`);
  check(ids.size === delivered.length, "offline queue: delivered exactly once (unique ids)");
  shot("04-flushed");

  // ---- consent: opt out stops traffic ----
  await step("optOut");
  const afterOptOut = eventsOf(await state()).length;
  await step("track", { count: 3 });
  await step("flush");
  check(eventsOf(await state()).length === afterOptOut, "opt out: tracked events are not collected or sent");
  shot("05-opted-out");
  await step("optIn");
  await step("signOut");
  s = await state();
  check(list(s.sessions).length === 0 || s.sessions === 0, "sign out: the session is gone at the mock");
} finally {
  mockProc?.kill();
  brandProc?.kill();
}
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("\nall checks passed");
