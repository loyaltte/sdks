// The version of every SDK, read from the SDK's own source (so the portal can never show a stale one).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// When Astro bundles this file, import.meta.url points into dist/chunks: the build always runs with the portal as cwd.
const here = dirname(fileURLToPath(import.meta.url));
export const PORTAL = here.endsWith("scripts") ? join(here, "..") : process.cwd();
export const PACKAGES = join(PORTAL, "..");
const read = (...p) => readFileSync(join(PACKAGES, ...p), "utf8");
const grab = (text, re, what) => {
  const m = re.exec(text);
  if (!m) throw new Error(`Cannot read the ${what} version`);
  return m[1];
};

export const versions = {
  android: grab(read("sdk-android", "build.gradle.kts"), /VERSION_NAME"\) as String\?\) \?: "([\d.]+)"/, "Android"),
  ios: grab(read("sdk-ios", "Sources", "LoyaltteSDK", "Options.swift"), /current = "([\d.]+)"/, "iOS"),
  web: JSON.parse(read("sdk-web", "package.json")).version,
  "react-native": JSON.parse(read("sdk-react-native", "package.json")).version,
  flutter: grab(read("sdk-flutter", "pubspec.yaml"), /^version: ([\d.]+)/m, "Flutter"),
  spec: JSON.parse(read("sdk-spec", "package.json")).version,
  // the server SDKs and the WooCommerce plugin
  node: JSON.parse(read("sdk-node", "package.json")).version,
  python: grab(read("sdk-python", "src", "loyaltte", "_version.py"), /__version__ = "([\d.]+)"/, "Python"),
  php: grab(read("sdk-php", "src", "Version.php"), /VERSION = '([\d.]+)'/, "PHP"),
  java: grab(read("sdk-java", "src", "main", "java", "com", "loyaltte", "Version.java"), /VERSION = "([\d.]+)"/, "Java"),
  dotnet: grab(read("sdk-dotnet", "src", "Loyaltte", "Loyaltte.csproj"), /<Version>([\d.]+)<\/Version>/, ".NET"),
  woocommerce: grab(read("woocommerce", "loyaltte-for-woocommerce.php"), /^\s*\* Version:\s+([\d.]+)/m, "WooCommerce"),
  magento: JSON.parse(read("magento", "composer.json")).version,
};

/** Git tag of each release in the public repository (github.com/loyaltte/sdks). */
export const tags = {
  android: `android-v${versions.android}`,
  ios: `v${versions.ios}`,
  web: `web-v${versions.web}`,
  "react-native": `react-native-v${versions["react-native"]}`,
  flutter: `flutter-v${versions.flutter}`,
  java: `java-v${versions.java}`,
  woocommerce: `woocommerce-v${versions.woocommerce}`,
};

if (import.meta.url === `file://${process.argv[1]}`) console.log(JSON.stringify({ versions, tags }, null, 2));
