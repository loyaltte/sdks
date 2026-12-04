#!/usr/bin/env node
// Every code sample on the portal is a real file under samples/. This builds or runs them all:
//
//   js       loyaltte.js (the real source) runs the web samples in a fake browser against the SDK mock server
//   ts       the React Native samples are type-checked, then run against the mock
//   server   Node, Python, PHP, Java and Go sign customers in and verify webhooks: each must reproduce the contract's
//            identity vectors (packages/sdk-spec/contract/rules/identity.json); the Node sign-in endpoint is called for real
//   install  the install lines name the released versions and tags (--online also resolves the Swift package from GitHub)
//   curl     every curl sample names a real operation of the OpenAPI spec and sends valid JSON
//   android  the Kotlin samples compile against the Android SDK (gradle :docs-samples:compileDebugKotlin)
//   swift    the Swift samples build against the iOS SDK for the iOS Simulator (xcodebuild)
//   dart     the Dart samples pass `flutter analyze` against the Flutter plugin (needs the Flutter SDK)
//
//   node scripts/check-samples.mjs                  everything
//   node scripts/check-samples.mjs --only=js,server a subset
//   node scripts/check-samples.mjs --skip=android,swift
import { createHmac } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { PACKAGES, PORTAL } from "./versions.mjs";
import { makeBrowser } from "./lib/fake-browser.mjs";

const SAMPLES = join(PORTAL, "samples");
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1]?.split(",");
const only = arg("only");
const skip = arg("skip") ?? [];
const GROUPS = ["js", "ts", "server", "curl", "install", "android", "swift", "dart"];
const wanted = GROUPS.filter((g) => (!only || only.includes(g)) && !skip.includes(g));

const results = [];
let failed = false;
const record = (group, ok, detail) => {
  results.push({ group, ok, detail });
  if (!ok) failed = true;
  console.log(`${ok ? "ok  " : "FAIL"} ${group.padEnd(8)} ${detail}`);
};
const assert = (group, condition, detail) => {
  if (!condition) record(group, false, detail);
  return Boolean(condition);
};

const { createMock, FIXTURES } = await import(pathToFileURL(join(PACKAGES, "sdk-spec", "mock", "server.mjs")).href);
const identity = JSON.parse(readFileSync(join(PACKAGES, "sdk-spec", "contract", "rules", "identity.json"), "utf8"));
const spec = JSON.parse(readFileSync(join(PACKAGES, "sdk-spec", "openapi.json"), "utf8"));
const MOCK_KEY = FIXTURES.publishableKey;
const read = (...p) => readFileSync(join(SAMPLES, ...p), "utf8");
const PLACEHOLDER_KEY = "lak_…";

function sh(cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...options });
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim(), status: r.status };
}
function javaHome() {
  if (process.env.JAVA_HOME && existsSync(join(process.env.JAVA_HOME, "bin", "java"))) return process.env.JAVA_HOME;
  const brew = sh("brew", ["--prefix", "openjdk@17"]);
  const home = join(brew.out, "libexec", "openjdk.jdk", "Contents", "Home");
  return brew.ok && existsSync(home) ? home : null;
}

// A fetch that sends the samples' production addresses and placeholder key to the mock instead.
function mockFetch(mockBase, extraRoutes = {}) {
  return async (input, init = {}) => {
    let url = String(input);
    for (const [from, to] of Object.entries(extraRoutes)) if (url.startsWith(from)) url = to + url.slice(from.length);
    url = url.replace("https://api.loyaltte.com", mockBase);
    const swap = (text) => (typeof text === "string" ? text.replaceAll(PLACEHOLDER_KEY, MOCK_KEY) : text);
    const headers = {};
    for (const [k, v] of Object.entries(init.headers ?? {})) headers[k] = swap(String(v));
    return fetch(url, { ...init, headers, body: swap(init.body) });
  };
}

// ------------------------------------------------------------------------------------------------ js
async function checkJs(mock, base) {
  const { createSignInServer } = await import(pathToFileURL(join(SAMPLES, "server", "node", "endpoint.mjs")).href);
  const site = createSignInServer({ identifySecret: FIXTURES.identifySecret, customerOf: () => FIXTURES.customerPhone });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const siteBase = `http://127.0.0.1:${site.address().port}`;
  await fetch(`${base}/__mock/reset`, { method: "POST" });

  const snippet = read("web", "snippet.html");
  const attrs = {};
  for (const m of snippet.matchAll(/(data-[a-z-]+)="([^"]*)"/g)) attrs[m[1]] = m[2];
  assert("js", attrs["data-key"] === PLACEHOLDER_KEY && attrs["data-endpoint"] === "https://api.loyaltte.com/api/v1", "the script tag has the key and endpoint attributes");
  attrs["data-key"] = MOCK_KEY;
  attrs["data-auto-page"] = "false";
  const browser = makeBrowser({ scriptAttrs: attrs, fetchImpl: mockFetch(base, { "/loyaltte/sign-in": `${siteBase}/loyaltte/sign-in` }) });
  const code = readFileSync(join(PACKAGES, "sdk-web", "src", "loyaltte.js"), "utf8");
  browser.run(code, "loyaltte.js");
  const sdk = browser.context.loyaltte;
  const ok = assert("js", sdk && sdk.enabled === true, "loyaltte.js starts in the fake browser (key accepted)");
  if (ok) {
    const dts = readFileSync(join(PACKAGES, "sdk-web", "src", "loyaltte.d.ts"), "utf8");
    const block = dts.slice(dts.indexOf("export interface Loyaltte {"), dts.indexOf("declare global"));
    const declared = new Set([...block.matchAll(/^  (\w+)\(/gm)].map((m) => m[1]));
    const props = new Set([...block.matchAll(/^  readonly (\w+):/gm)].map((m) => m[1]));
    const runtimeFns = new Set(Object.keys(sdk).filter((k) => typeof sdk[k] === "function"));
    const runtimeProps = new Set(Object.keys(sdk).filter((k) => typeof sdk[k] !== "function" && !k.startsWith("_")));
    const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
    assert("js", same(declared, runtimeFns), `loyaltte.d.ts methods match the runtime: declared ${[...declared]} vs runtime ${[...runtimeFns]}`);
    assert("js", same(props, runtimeProps), `loyaltte.d.ts properties match the runtime: declared ${[...props]} vs runtime ${[...runtimeProps]}`);
    browser.run(`(async () => { ${read("web", "events.js")}; await loyaltte.flush(); })()`, "events.js");
    await browser.run("loyaltte.flush()");
    await new Promise((r) => setTimeout(r, 50));
    await browser.run("loyaltte.flush()");
    browser.run(read("web", "identify.js").replace(/^\/\/.*$/gm, ""), "identify.js");
    const signedIn = await browser.run("signCustomerIn()");
    assert("js", signedIn === true, "web identify sample signs the customer in through the Node sign-in endpoint");
    browser.run(`(async () => { ${read("web", "flush.js")} })()`, "flush.js");
    await browser.run("loyaltte.flush()");
    await browser.run("signCustomerOut()");
    const state = await (await fetch(`${base}/__mock/state`)).json();
    const names = new Set(Object.values(state.events).map((e) => e.name ?? e.type));
    for (const n of ["product_viewed", "cart_updated", "checkout_started", "coupon_applied"])
      assert("js", names.has(n), `the mock received the "${n}" event`);
    const requests = await (await fetch(`${base}/__mock/requests`)).json();
    assert("js", requests.some((r) => /identify/.test(r.operationId ?? r.path ?? "") && (r.status ?? 200) === 200), "the mock accepted the signed identify");
    assert("js", requests.some((r) => /sign-?out/i.test(r.operationId ?? r.path ?? "")), "the mock received sign-out");
    if (!results.some((r) => r.group === "js" && !r.ok)) record("js", true, "web samples run against loyaltte.js and the mock server");
  }
  browser.stop();
  site.close();
}

// ------------------------------------------------------------------------------------------------ ts
async function checkTs(mock, base) {
  const dir = join(SAMPLES, "react-native");
  const tsc = join(PORTAL, "node_modules", ".bin", "tsc");
  const t = sh(tsc, ["-p", join(dir, "tsconfig.json")]);
  if (!t.ok) return record("ts", false, `tsc failed:\n${t.out}`);
  record("ts", true, "React Native samples type-check against the SDK source");
  await fetch(`${base}/__mock/reset`, { method: "POST" });
  // async: the mock server lives in this process, so a blocking spawn would deadlock it
  const child = await new Promise((resolve) => {
    const p = spawn(process.execPath, ["--experimental-transform-types", "--no-warnings", "--import", join(PORTAL, "scripts", "lib", "register-ts-resolve.mjs"), join(PORTAL, "scripts", "lib", "run-rn.mts"), base], {
      env: { ...process.env, MOCK_KEY, IDENTIFY_SECRET: FIXTURES.identifySecret, CUSTOMER: FIXTURES.customerPhone },
    });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    const timer = setTimeout(() => { p.kill(); resolve({ ok: false, out: `${out}\ntimed out` }); }, 60000);
    p.on("close", (code) => { clearTimeout(timer); resolve({ ok: code === 0, out: out.trim() }); });
  });
  record("ts", child.ok, child.ok ? "React Native samples run against the SDK and the mock server" : `run failed:\n${child.out}`);
}

// ------------------------------------------------------------------------------------------------ server
const b64 = (s) => Buffer.from(s, "utf8").toString("base64");
const SECRET = identity.secret;

function webhookCases() {
  const body = Buffer.from('{"id":"7a8b9c0d-1e2f-4a3b-c4d5-e6f7a8b9c0d1","type":"purchase.completed","data":{"customer_id":"3f1c","store_id":null,"note":"Åsa ü 日本"}}', "utf8");
  const whsec = "whsec_contract_test_secret_0001";
  const now = 1794000000;
  const mac = (t, b = body) => createHmac("sha256", whsec).update(`${t}.`).update(b).digest("hex");
  const other = mac(now, Buffer.from("tampered"));
  return [
    { name: "valid", header: `t=${now},v1=${mac(now)}`, body, expect: true },
    { name: "valid, rotation (second v1 matches)", header: `t=${now},v1=${other},v1=${mac(now)}`, body, expect: true },
    { name: "tampered body", header: `t=${now},v1=${mac(now)}`, body: Buffer.from("tampered"), expect: false },
    { name: "wrong secret", header: `t=${now},v1=${createHmac("sha256", "whsec_other").update(`${now}.`).update(body).digest("hex")}`, body, expect: false },
    { name: "older than 5 minutes", header: `t=${now - 301},v1=${mac(now - 301)}`, body, expect: false },
    { name: "5 minutes exactly is fine", header: `t=${now - 300},v1=${mac(now - 300)}`, body, expect: true },
    { name: "from the future (> 5 minutes)", header: `t=${now + 301},v1=${mac(now + 301)}`, body, expect: false },
    { name: "no timestamp", header: `v1=${mac(now)}`, body, expect: false },
    { name: "no signature", header: `t=${now}`, body, expect: false },
    { name: "garbage signature", header: `t=${now},v1=zz`, body, expect: false },
  ].map((c) => ({ ...c, secret: whsec, now }));
}

function lines() {
  const out = [];
  for (const v of identity.vectors) {
    out.push({ line: `sign\t${SECRET}\t${b64(v.customer_id)}\t${v.timestamp}\t${v.install_id}`, expect: v.install_bound, what: `install-bound ${v.customer_id}` });
    out.push({ line: `sign\t${SECRET}\t${b64(v.customer_id)}\t${v.timestamp}\t-`, expect: v.plain, what: `plain ${v.customer_id}` });
  }
  for (const c of webhookCases())
    out.push({ line: `verify\t${c.secret}\t${c.now}\t${b64(c.header)}\t${c.body.toString("base64")}`, expect: String(c.expect), what: `webhook: ${c.name}` });
  return out;
}

function runHarness(label, cmd, args, options, cases) {
  const r = spawnSync(cmd, args, { input: cases.map((c) => c.line).join("\n") + "\n", encoding: "utf8", ...options });
  if (r.status !== 0) return record("server", false, `${label}: failed to run\n${r.stdout}${r.stderr}`);
  const got = r.stdout.trim().split("\n");
  let bad = 0;
  cases.forEach((c, i) => {
    if (got[i] !== c.expect) {
      bad += 1;
      record("server", false, `${label}: ${c.what}: expected ${c.expect}, got ${got[i]}`);
    }
  });
  if (!bad) record("server", true, `${label}: ${identity.vectors.length * 2} identity vectors and ${webhookCases().length} webhook cases match`);
}

async function checkServer() {
  const cases = lines();
  const dir = (l) => join(SAMPLES, "server", l);
  // Node: in process, same vectors
  const node = await import(pathToFileURL(join(dir("node"), "sign.mjs")).href);
  const verify = await import(pathToFileURL(join(dir("node"), "verify.mjs")).href);
  let nodeBad = 0;
  for (const v of identity.vectors) {
    if (node.signLoyaltteIdentity(SECRET, v.customer_id, v.install_id, v.timestamp).signature !== v.install_bound) nodeBad++;
    if (node.signLoyaltteIdentity(SECRET, v.customer_id, null, v.timestamp).signature !== v.plain) nodeBad++;
  }
  for (const c of webhookCases()) if (verify.verifyLoyaltteSignature(c.secret, c.header, c.body, c.now) !== c.expect) { nodeBad++; console.log("node webhook mismatch:", c.name); }
  record("server", nodeBad === 0, `node: identity vectors and webhook cases ${nodeBad ? "DO NOT match" : "match"}`);

  runHarness("python", "python3", ["-I", "_harness.py"], { cwd: dir("python"), env: { ...process.env, PYTHONPATH: dir("python") } }, cases);
  const php = sh("php", ["-v"]);
  if (php.ok) runHarness("php", "php", ["_harness.php"], { cwd: dir("php") }, cases);
  else record("server", false, "php is not installed (brew install php)");

  const home = javaHome();
  if (!home) record("server", false, "java 17 not found (set JAVA_HOME)");
  else {
    const out = join(PORTAL, ".generated", "java-samples");
    const env = { ...process.env, JAVA_HOME: home };
    const c = sh(join(home, "bin", "javac"), ["-d", out, ...readdirSync(dir("java")).filter((f) => f.endsWith(".java")).map((f) => join(dir("java"), f))], { env });
    if (!c.ok) record("server", false, `java: compile failed\n${c.out}`);
    else runHarness("java", join(home, "bin", "java"), ["-Dfile.encoding=UTF-8", "-cp", out, "Harness"], { env }, cases);
  }
  const go = sh("go", ["version"]);
  if (go.ok) runHarness("go", "go", ["run", "."], { cwd: dir("go") }, cases);
  else record("server", false, "go is not installed (brew install go)");

  // the Node sign-in endpoint, for real
  const { createSignInServer } = await import(pathToFileURL(join(dir("node"), "endpoint.mjs")).href);
  const server = createSignInServer({ identifySecret: SECRET, customerOf: (req) => (req.headers.cookie === "session=ok" ? "KAV-1029" : null) });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/loyaltte/sign-in`;
  const post = (body, headers = {}) => fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  const anonymous = await post({ installId: "inst_3f2a9c1d7b" });
  const bad = await post({ installId: "x" }, { cookie: "session=ok" });
  const good = await post({ installId: "inst_3f2a9c1d7b" }, { cookie: "session=ok" });
  const j = await good.json();
  const expected = createHmac("sha256", SECRET).update(`KAV-1029:${j.timestamp}:inst_3f2a9c1d7b`).digest("hex");
  record(
    "server",
    anonymous.status === 401 && bad.status === 400 && good.status === 200 && j.signature === expected && j.customerId === "KAV-1029",
    "node: the sign-in endpoint refuses strangers and bad install ids, and signs a logged-in customer",
  );
  server.close();
}

// ------------------------------------------------------------------------------------------------ curl
function checkCurl() {
  const dir = join(SAMPLES, "server", "curl");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sh"));
  for (const f of files) {
    const text = read("server", "curl", f);
    const syntax = sh("bash", ["-n", join(dir, f)]);
    if (!syntax.ok) return record("curl", false, `${f}: bash syntax error\n${syntax.out}`);
    const url = /https:\/\/api\.loyaltte\.com(\/[^\s"'?]*)/.exec(text);
    if (!url) return record("curl", false, `${f}: no api.loyaltte.com address`);
    const body = /-d '([\s\S]*?)'\s*$/m.exec(text.replace(/# (end)?region.*\n/g, ""));
    const method = (/-X (\w+)/.exec(text)?.[1] ?? (body ? "POST" : "GET")).toLowerCase();
    const path = url[1];
    const op = Object.entries(spec.paths).find(([p, item]) => item[method] && new RegExp(`^${p.replace(/\{[^}]+\}/g, "[^/]+")}$`).test(path));
    if (!op) return record("curl", false, `${f}: ${method.toUpperCase()} ${path} is not in the OpenAPI spec`);
    if (body) {
      let parsed;
      try { parsed = JSON.parse(body[1]); } catch (e) { return record("curl", false, `${f}: the JSON body is not valid: ${e.message}`); }
      const schema = op[1][method].requestBody?.content?.["application/json"]?.schema;
      const required = schema && !schema.$ref ? (schema.required ?? []) : [];
      const missing = required.filter((k) => !(k in parsed));
      if (missing.length) return record("curl", false, `${f}: the body lacks required field(s) ${missing.join(", ")}`);
    }
    const needsKey = (op[1][method].parameters ?? []).find((p) => p.name === "Idempotency-Key" && p.required);
    if (needsKey && !/Idempotency-Key/.test(text)) return record("curl", false, `${f}: this operation needs an Idempotency-Key header`);
  }
  record("curl", files.length > 0, `${files.length} curl samples name real operations of the spec, send valid JSON with the required fields and headers`);
}

const read_pkg = (rel) => readFileSync(join(PACKAGES, rel), "utf8");
// ------------------------------------------------------------------------------------------------ install
async function checkInstall() {
  const { versions, tags } = await import(pathToFileURL(join(PORTAL, "scripts", "versions.mjs")).href);
  const a = read("install", "android-build.gradle.kts");
  const ok = a.includes(`loyaltte-sdk:${tags.android}"`) && a.includes(`loyaltte-sdk-fcm:${tags.android}"`);
  record("install", ok, ok ? `Android install lines use ${tags.android}` : `the Android install lines must use ${tags.android}`);
  const pod = read("install", "ios-Podfile");
  record("install", pod.includes(`:tag => '${tags.ios}'`), `CocoaPods line uses ${tags.ios}`);
  const spm = read("install", "ios-Package.swift");
  record("install", spm.includes(`from: "${versions.ios}"`) && spm.includes('package: "sdks"'), "SwiftPM line uses the released version and the package identity \"sdks\"");
  const rn = read("install", "rn-install.sh");
  record("install", rn.includes(`--branch ${tags["react-native"]}`), `React Native install uses ${tags["react-native"]}`);
  record("install", rn.includes(`loyaltte-sdk-react-native-${versions["react-native"]}.tgz`), `React Native install packs and installs ${versions["react-native"]}`);
  const rpod = read("install", "rn-Podfile");
  record("install", rpod.includes(`:tag => '${tags.ios}'`), `React Native CocoaPods line uses ${tags.ios}`);
  const { NATIVE } = await import(pathToFileURL(join(PACKAGES, "sdk-react-native", "plugin", "transform.js")).href);
  const gradleDefault = read_pkg("sdk-react-native/android/build.gradle").includes(`?: "${tags.android}"`);
  record("install", gradleDefault, "the React Native Android module defaults to the released Android tag");
  record("install", NATIVE.androidTag === tags.android && NATIVE.iosTag === tags.ios, "the React Native plugin and module pin the released Android and iOS tags");
  const rgr = read("install", "rn-gradle.properties");
  record("install", rgr.includes(`Loyaltte_sdkVersion=${tags.android}`), `React Native Gradle property uses ${tags.android}`);
  const fpub = read("install", "flutter-pubspec.yaml");
  record("install", fpub.includes(`ref: ${tags.flutter}`) && fpub.includes("path: packages/sdk-flutter"), `Flutter install uses ${tags.flutter}`);
  const fpod = read("install", "flutter-Podfile");
  record("install", fpod.includes(`:tag => '${tags.ios}'`), `Flutter CocoaPods line uses ${tags.ios}`);
  if (process.argv.includes("--online")) {
    const dir = join(PORTAL, ".generated", "spm-check");
    sh("rm", ["-rf", dir]);
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(join(dir, "Sources", "App"), { recursive: true });
    writeFileSync(join(dir, "Package.swift"), `// swift-tools-version:5.9\nimport PackageDescription\nlet package = Package(name: "App", platforms: [.iOS(.v15), .macOS(.v12)],\n  dependencies: [.package(url: "https://github.com/loyaltte/sdks.git", from: "${versions.ios}")],\n  targets: [.target(name: "App", dependencies: [.product(name: "LoyaltteSDK", package: "sdks")], path: "Sources/App")])\n`);
    writeFileSync(join(dir, "Sources", "App", "a.swift"), "import Foundation\nimport LoyaltteSDK\npublic func go() { try? Loyaltte.configure(publishableKey: \"lak_x1234567\", baseURL: URL(string: \"https://api.loyaltte.com\")!) }\n");
    const r = sh("swift", ["build"], { cwd: dir });
    record("install", r.ok, r.ok ? "the SwiftPM install resolves from github.com/loyaltte/sdks and builds" : `swift build failed:\n${r.out.slice(-600)}`);
  }
}

// ------------------------------------------------------------------------------------------------ native
function checkAndroid() {
  const home = javaHome();
  const sdk = process.env.ANDROID_HOME ?? "/opt/homebrew/share/android-commandlinetools";
  if (!home || !existsSync(sdk)) return record("android", false, "needs JAVA_HOME (openjdk 17) and ANDROID_HOME");
  const r = sh("./gradlew", [":docs-samples:compileDebugKotlin", "--console=plain", "-q"], {
    cwd: join(PACKAGES, "sdk-android"),
    env: { ...process.env, JAVA_HOME: home, ANDROID_HOME: sdk },
    maxBuffer: 1 << 26,
  });
  record("android", r.ok, r.ok ? "Kotlin samples compile against loyaltte-sdk and loyaltte-sdk-fcm" : `gradle failed:\n${r.out.split("\n").filter((l) => /^e: |error|FAILED|What went wrong/.test(l)).join("\n")}`);
}
function checkSwift() {
  if (process.platform !== "darwin") return record("swift", false, "the Swift samples need macOS and Xcode");
  const r = sh("xcodebuild", ["-scheme", "PortalSamples", "-destination", "generic/platform=iOS Simulator", "-derivedDataPath", join(PORTAL, ".generated", "swift-dd"), "build"], {
    cwd: join(SAMPLES, "swift"),
    maxBuffer: 1 << 26,
  });
  record("swift", r.ok, r.ok ? "Swift samples build against LoyaltteSDK for the iOS Simulator" : `xcodebuild failed:\n${r.out.split("\n").filter((l) => /error:/.test(l)).join("\n")}`);
}

function checkDart() {
  const dir = join(SAMPLES, "flutter");
  const pub = sh("flutter", ["pub", "get"], { cwd: dir });
  if (!pub.ok) return record("dart", false, `flutter pub get failed (is the Flutter SDK installed?):\n${pub.out.slice(-600)}`);
  const r = sh("flutter", ["analyze", "--no-pub"], { cwd: dir });
  record("dart", r.ok, r.ok ? "Dart samples pass flutter analyze against the Flutter plugin" : `flutter analyze failed:\n${r.out}`);
}

// ------------------------------------------------------------------------------------------------ run
const mock = createMock();
const port = await mock.listen(0);
const base = `http://127.0.0.1:${port}`;
try {
  if (wanted.includes("js")) await checkJs(mock, base);
  if (wanted.includes("ts")) await checkTs(mock, base);
  if (wanted.includes("server")) await checkServer();
  if (wanted.includes("curl")) checkCurl();
  if (wanted.includes("install")) await checkInstall();
  if (wanted.includes("android")) checkAndroid();
  if (wanted.includes("swift")) checkSwift();
  if (wanted.includes("dart")) checkDart();
} catch (e) {
  record("harness", false, e.stack ?? String(e));
} finally {
  await mock.close();
}
console.log(`\n${results.filter((r) => r.ok).length} passed, ${results.filter((r) => !r.ok).length} failed (${wanted.join(", ")})`);
process.exit(failed ? 1 : 0);
