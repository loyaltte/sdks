#!/usr/bin/env node
// Builds apps/web/public/loyaltte.js (minified) from src/loyaltte.js and prints its size.
//   node build.mjs           write the file
//   node build.mjs --check   fail when the committed file differs from a fresh build (CI/drift check)
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { minify } from "terser";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, "src", "loyaltte.js");
const OUT = join(HERE, "..", "..", "apps", "web", "public", "loyaltte.js");

export async function build() {
  const source = readFileSync(SRC, "utf8");
  const result = await minify(source, {
    ecma: 2020,
    compress: { passes: 2 },
    mangle: { properties: false },
    format: { comments: /^!/ }, // keep the leading license-style banner only
  });
  return result.code + "\n";
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const code = await build();
  const size = `${Buffer.byteLength(code)} bytes minified, ${gzipSync(code, { level: 9 }).length} bytes gzipped`;
  if (process.argv.includes("--check")) {
    if (readFileSync(OUT, "utf8") !== code) {
      console.error("apps/web/public/loyaltte.js is out of date: run `pnpm -C packages/sdk-web build`.");
      process.exit(1);
    }
    console.log(`loyaltte.js is up to date (${size}).`);
  } else {
    writeFileSync(OUT, code);
    console.log(`wrote apps/web/public/loyaltte.js: ${size}`);
  }
}
