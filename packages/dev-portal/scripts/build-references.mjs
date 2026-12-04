#!/usr/bin/env node
// Generates the five SDK references from the code's own doc comments into .generated/reference/<name>:
//
//   android        Dokka (Kotlin): loyaltte-sdk and loyaltte-sdk-fcm        ./gradlew dokkaGenerate
//   ios            DocC (Swift): LoyaltteSDK, static HTML                   xcodebuild docbuild + docc transform-for-static-hosting
//   web            TypeDoc: loyaltte.js (packages/sdk-web/src/loyaltte.d.ts)
//   react-native   TypeDoc: @loyaltte/sdk-react-native
//   flutter        dartdoc (Dart): loyaltte_sdk (packages/sdk-flutter)         dart doc
//
//   node scripts/build-references.mjs                 all five
//   node scripts/build-references.mjs web react-native
//
// Undocumented public API fails the build: Dokka reports it, DocC warns about it, TypeDoc validates it.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { postprocess } from "./postprocess-reference.mjs";
import { PACKAGES, PORTAL } from "./versions.mjs";

const OUT = join(PORTAL, ".generated", "reference");
const targets = process.argv.slice(2).length ? process.argv.slice(2) : ["android", "ios", "web", "react-native", "flutter"];

function run(label, cmd, args, options = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, ...options });
  const text = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  if (r.status !== 0) {
    console.error(`${label} failed (${cmd} ${args.join(" ")}):\n${text.split("\n").slice(-40).join("\n")}`);
    process.exit(1);
  }
  return text;
}
function javaHome() {
  if (process.env.JAVA_HOME && existsSync(join(process.env.JAVA_HOME, "bin", "java"))) return process.env.JAVA_HOME;
  const r = spawnSync("brew", ["--prefix", "openjdk@17"], { encoding: "utf8" });
  const home = join(r.stdout.trim(), "libexec", "openjdk.jdk", "Contents", "Home");
  return r.status === 0 && existsSync(home) ? home : undefined;
}

function typedoc(name) {
  rmSync(join(OUT, name), { recursive: true, force: true });
  run(`TypeDoc (${name})`, join(PORTAL, "node_modules", ".bin", "typedoc"), ["--options", join(PORTAL, "typedoc", `${name === "web" ? "web" : "rn"}.json`)], { cwd: PORTAL });
}

function dokka() {
  const home = javaHome();
  const sdk = process.env.ANDROID_HOME ?? "/opt/homebrew/share/android-commandlinetools";
  if (!home || !existsSync(sdk)) {
    console.error("Dokka needs JDK 17 (JAVA_HOME) and the Android SDK (ANDROID_HOME, platform android-35).");
    process.exit(1);
  }
  const cwd = join(PACKAGES, "sdk-android");
  const text = run("Dokka", "./gradlew", ["dokkaGenerate", "--console=plain", "--rerun-tasks"], { cwd, env: { ...process.env, JAVA_HOME: home, ANDROID_HOME: sdk } });
  const warnings = [...new Set(text.split("\n").filter((l) => /^w: \[:[\w-]+:dokka/.test(l)).map((l) => l.replace(/^w: \[[^\]]*\] /, "")))];
  if (warnings.length) {
    console.error(`Dokka warnings (undocumented public API or a broken link):\n${warnings.join("\n")}`);
    process.exit(1);
  }
  rmSync(join(OUT, "android"), { recursive: true, force: true });
  cpSync(join(cwd, "build", "dokka", "html"), join(OUT, "android"), { recursive: true });
}

function docc() {
  if (process.platform !== "darwin") {
    console.error("DocC needs macOS and Xcode. In CI this runs on a macOS runner (see .github/workflows/developer-portal.yml).");
    process.exit(1);
  }
  const cwd = join(PACKAGES, "sdk-ios");
  const dd = join(PORTAL, ".generated", "docc-dd");
  rmSync(dd, { recursive: true, force: true });
  const text = run("DocC", "xcodebuild", ["docbuild", "-scheme", "LoyaltteSDK", "-destination", "generic/platform=iOS Simulator", "-derivedDataPath", dd], { cwd });
  const warnings = [...new Set(text.split("\n").filter((l) => /Sources\/LoyaltteSDK\/.*warning:/.test(l)).map((l) => l.replace(/^.*Sources\/LoyaltteSDK\//, "")))];
  if (warnings.length) {
    console.error(`DocC warnings (undocumented parameter, broken symbol link):\n${warnings.join("\n")}`);
    process.exit(1);
  }
  const archive = join(dd, "Build", "Products", "Debug-iphonesimulator", "LoyaltteSDK.doccarchive");
  if (!existsSync(archive)) {
    console.error(`DocC produced no archive at ${archive}`);
    process.exit(1);
  }
  rmSync(join(OUT, "ios"), { recursive: true, force: true });
  run("DocC static export", "xcrun", ["docc", "process-archive", "transform-for-static-hosting", archive, "--output-path", join(OUT, "ios"), "--hosting-base-path", "/reference/ios"]);
}

function dartdoc() {
  const cwd = join(PACKAGES, "sdk-flutter");
  run("flutter pub get", "flutter", ["pub", "get"], { cwd });
  rmSync(join(OUT, "flutter"), { recursive: true, force: true });
  const text = run("dartdoc", "dart", ["doc", "--output", join(OUT, "flutter")], { cwd });
  // Undocumented public API is already refused by the public_member_api_docs lint (flutter analyze); dartdoc adds broken links.
  if (!/Found 0 warnings and 0 errors/.test(text)) {
    console.error(`dartdoc reported warnings (a broken doc link or an unresolved reference):\n${text.split("\n").filter((l) => /warning|error/i.test(l)).join("\n")}`);
    process.exit(1);
  }
  // dartdoc's library page redirects to "../loyaltte_sdk/", a folder it never writes an index for: point it at the landing page.
  const lib = join(OUT, "flutter", "loyaltte_sdk");
  if (!existsSync(join(lib, "index.html")))
    writeFileSync(join(lib, "index.html"), '<!doctype html><meta charset="utf-8"><title>loyaltte_sdk</title><meta http-equiv="refresh" content="0; url=../index.html"><a href="../index.html">loyaltte_sdk</a>');
}

mkdirSync(OUT, { recursive: true });
for (const t of targets) {
  const started = Date.now();
  if (t === "android") dokka();
  else if (t === "ios") docc();
  else if (t === "web" || t === "react-native") typedoc(t);
  else if (t === "flutter") dartdoc();
  else {
    console.error(`unknown reference "${t}"`);
    process.exit(1);
  }
  const pages = postprocess(join(OUT, t), t);
  console.log(`reference ${t}: ${pages} pages (${((Date.now() - started) / 1000).toFixed(0)}s)`);
}
writeFileSync(join(OUT, "manifest.json"), JSON.stringify({ generated: readdirSync(OUT).filter((n) => n !== "manifest.json") }, null, 2));
