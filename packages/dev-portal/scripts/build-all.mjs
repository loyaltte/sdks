#!/usr/bin/env node
// `pnpm build`: everything, in order, stopping at the first failure.
//   1. samples   every code sample compiled or run (js, ts, server, curl, install, android, swift)
//   2. references Dokka + DocC + TypeDoc, from the SDKs' doc comments
//   3. site       the Astro build, the references merged in, the portal search over all of it
//   4. links      every internal link and asset in dist/
// Flags: --skip-samples, --skip-native (no Gradle/Xcode samples, used where those aren't installed), --refs-only-web
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { PORTAL } from "./versions.mjs";

const flag = (f) => process.argv.includes(f);
function step(label, cmd, args) {
  console.log(`\n== ${label}`);
  const r = spawnSync(cmd, args, { cwd: PORTAL, stdio: "inherit" });
  if (r.status !== 0) {
    console.error(`\nbuild stopped: ${label} failed`);
    process.exit(r.status ?? 1);
  }
}
const node = process.execPath;
const bin = (n) => join(PORTAL, "node_modules", ".bin", n);

if (!flag("--skip-samples")) step("samples", node, ["scripts/check-samples.mjs", ...(flag("--skip-native") ? ["--skip=android,swift"] : [])]);
if (!flag("--skip-refs")) step("references", node, ["scripts/build-references.mjs", ...(flag("--skip-native") ? ["web", "react-native", "flutter"] : [])]);
step("prepare", node, ["scripts/prepare.mjs"]);
step("site", bin("astro"), ["build"]);

const refs = join(PORTAL, ".generated", "reference");
if (existsSync(refs)) {
  cpSync(refs, join(PORTAL, "dist", "reference"), { recursive: true });
  rmSync(join(PORTAL, "dist", "reference", "manifest.json"), { force: true });
}
writeFileSync(join(PORTAL, "dist", ".nojekyll"), "");
// one search over the guides and the references (Starlight indexed only the guides)
step("search", bin("pagefind"), ["--site", "dist"]);
step("links", node, ["scripts/check-links.mjs"]);
console.log("\nportal built: dist/ (published to developers.loyaltte.com by the loyaltte/sdks workflow)");
